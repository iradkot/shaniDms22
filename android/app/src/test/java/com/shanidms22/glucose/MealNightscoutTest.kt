package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder

/** Exercise the actual request builder and response decoder without contacting a Nightscout site. */
class MealNightscoutTest {
  private val source = WidgetSyncConfiguration.Ready("https://example.invalid/ns/", "subject-abcdef", false)
  private val entry = MealEntry(
    "787f14c2-8509-4f01-a90e-c35cfee45b1e", widgetParseTimestamp("2026-12-12T23:58:31.271Z")!!,
    37.5, MealKind.CUSTOM, MealSpeed.SLOW, MealState.QUEUED,
  )

  private class Stub(url: URL, private val respond: (Stub) -> Int) : HttpURLConnection(url) {
    private val bytes = ByteArrayOutputStream()
    var response = "[]"
    var closed = false
    val posted: JSONObject get() {
      assertEquals(bytes.size(), fixedContentLength)
      return JSONObject(bytes.toString("UTF-8"))
    }
    override fun getOutputStream() = bytes
    override fun getResponseCode(): Int = respond(this)
    override fun getInputStream() = response.byteInputStream()
    override fun disconnect() { closed = true }
    override fun connect() = Unit
    override fun usingProxy() = false
  }

  private class Site {
    var rows = JSONArray()
    var readStatus = 200
    var readBody: String? = null
    var post: (JSONObject) -> Int = { rows.put(it); 200 }
    val calls = mutableListOf<Stub>()
    val methods get() = calls.map { it.requestMethod }

    fun open(url: URL): HttpURLConnection = Stub(url) { c ->
      if (c.requestMethod == "POST") post(c.posted)
      else {
        c.response = readBody ?: rows.toString()
        readStatus
      }
    }.also { calls.add(it) }
  }

  private fun Site.sync(
    meal: MealEntry = entry,
    config: WidgetSyncConfiguration.Ready = source,
    verifyOnly: Boolean = false,
    current: () -> Boolean = { true },
    before: () -> Boolean = { true },
  ) = MealNightscout.sync(config, meal, verifyOnly, current, ::open, before)

  @Test fun `permission diagnostic requires both treatment roles and an enabled server without posting`() {
    val urls = mutableListOf<String>()
    fun check(read: Int = 200, create: Int = 200, enabled: Boolean = true, supported: Boolean = true): MealAccess {
      urls.clear()
      return MealNightscout.checkAccess(source, { true }) { url ->
        Stub(url) { c ->
          urls.add(url.path)
          assertEquals("GET", c.requestMethod)
          assertFalse(c.instanceFollowRedirects)
          assertEquals(source.apiSecretSha1, c.getRequestProperty("api-secret"))
          assertNull(url.query)
          c.response = if (supported) """{"check":true}""" else "<html>Unavailable</html>"
          when (url.path) {
            "/ns/api/v2/authorization/debug/check/api:treatments:read" -> read
            "/ns/api/v2/authorization/debug/check/api:treatments:create" -> create
            "/ns/api/v1/status.json" -> {
              c.response = """{"apiEnabled":true,"careportalEnabled":$enabled}"""
              200
            }
            else -> throw AssertionError(url.path)
          }
        }
      }
    }
    assertEquals(MealAccess.ALLOWED, check())
    assertEquals(3, urls.size)
    assertEquals(MealAccess.NO_READ, check(read = 403))
    assertEquals(1, urls.size)
    assertEquals(MealAccess.NO_CREATE, check(create = 401))
    assertEquals(2, urls.size)
    assertEquals(MealAccess.DISABLED, check(enabled = false))
    assertEquals(MealAccess.UNKNOWN, check(create = 404))
    assertEquals(MealAccess.UNKNOWN, check(supported = false))
  }

  @Test fun `permission diagnostics stop at an account switch and never send a test treatment`() {
    var calls = 0
    val result = MealNightscout.checkAccess(source, { calls == 0 }) { url ->
      Stub(url) { c ->
        assertEquals("GET", c.requestMethod)
        calls++
        c.response = """{"check":true}"""
        200
      }
    }
    assertEquals(MealAccess.UNKNOWN, result)
    assertEquals(1, calls)
    assertEquals(MealAccess.UNKNOWN, MealNightscout.checkAccess(source.copy(baseUrl = "http://example.invalid"),
      { true }) { throw AssertionError("Refused sites cannot receive headers") })
  }

  @Test fun `posts one ordinary carb record and verifies it via the exact v1 legacy slot`() {
    val site = Site()
    var claims = 0
    assertEquals(MealUploadResult.SYNCED, site.sync(before = {
      assertEquals(listOf("GET"), site.methods)
      claims++
      true
    }))
    assertEquals(1, claims)
    assertEquals(listOf("GET", "POST", "GET"), site.methods)
    for (c in site.calls) {
      assertEquals("/ns/api/v1/treatments", c.url.path)
      assertFalse(c.instanceFollowRedirects)
      assertFalse(c.useCaches)
      assertTrue(c.closed)
      assertEquals(source.apiSecretSha1, c.getRequestProperty("api-secret"))
      assertFalse(c.url.toString().contains(source.apiSecretSha1))
      if (c.requestMethod == "POST") assertNull(c.url.query)
      else {
        val q = URLDecoder.decode(c.url.query, "UTF-8")
        assertTrue(q.contains("find[created_at][\$gte]=2026-12-12T23:58:31.271Z"))
        assertTrue(q.contains("find[created_at][\$lte]=2026-12-12T23:58:31.271Z"))
        assertTrue(q.contains("find[eventType]=Carb Correction"))
        assertTrue(q.contains("count=2"))
      }
    }
    val row = site.rows.getJSONObject(0)
    assertEquals(setOf("identifier", "enteredBy", "created_at", "eventType", "foodType", "notes", "carbs", "absorptionTime"),
      row.keys().asSequence().toSet())
    assertEquals(entry.id, row.getString("identifier"))
    assertEquals("ShaniDMS", row.getString("enteredBy"))
    assertEquals("Carb Correction", row.getString("eventType"))
    assertEquals("2026-12-12T23:58:31.271Z", row.getString("created_at"))
    assertEquals(37.5, row.getDouble("carbs"), 0.0)
    assertEquals(300, row.getInt("absorptionTime"))
    assertEquals(MealUploadResult.SYNCED, site.sync(before = { fail(); false }))
    assertEquals(1, site.methods.count { it == "POST" })
  }

  @Test fun `preserves SHA1 and records the juice label and fast absorption in minutes`() {
    val site = Site()
    val sha1 = "0123456789abcdef0123456789abcdef01234567"
    val juice = entry.copy(kind = MealKind.JUICE, speed = MealSpeed.FAST, grams = 10.0)
    assertEquals(MealUploadResult.SYNCED, site.sync(juice, source.copy(apiSecretSha1 = sha1)))
    assertTrue(site.calls.all { it.getRequestProperty("api-secret") == sha1 })
    val row = site.rows.getJSONObject(0)
    assertEquals("Juice", row.getString("foodType"))
    assertTrue(row.getString("notes").contains("Juice"))
    assertEquals(30, row.getInt("absorptionTime"))
  }

  @Test fun `never overwrites different or ambiguous records in the same legacy upsert slot`() {
    val site = Site()
    site.sync()
    val row = site.rows.getJSONObject(0)
    assertEquals(MealUploadResult.REJECTED, site.sync(entry.copy(grams = 12.0)))
    row.put("identifier", "other")
    assertEquals(MealUploadResult.REJECTED, site.sync())
    row.put("identifier", entry.id).put("insulin", 1)
    assertEquals(MealUploadResult.REJECTED, site.sync())
    row.remove("insulin")
    site.rows.put(row)
    assertEquals(MealUploadResult.REJECTED, site.sync())
    assertEquals(1, site.methods.count { it == "POST" })
  }

  @Test fun `dropped response can be reconciled but an empty read back never authorizes replay`() {
    val site = Site()
    site.post = { throw IOException("no response") }
    assertEquals(MealUploadResult.UNCONFIRMED, site.sync())
    assertEquals(MealUploadResult.UNCONFIRMED, site.sync(verifyOnly = true))
    site.readStatus = 403
    assertEquals(MealUploadResult.UNCONFIRMED, site.sync(entry.copy(state = MealState.SENDING)))
    site.readStatus = 200
    site.rows.put(site.calls[1].posted.put("insulin", JSONObject.NULL)
      .put("created_at", "2026-12-13T01:58:31.271+02:00"))
    assertEquals(MealUploadResult.SYNCED, site.sync(entry.copy(state = MealState.UNCONFIRMED)))
    assertEquals(1, site.methods.count { it == "POST" })
  }

  @Test fun `server responses require positive read back and never silently fall back to no credential`() {
    for ((status, expected) in mapOf(200 to MealUploadResult.UNCONFIRMED, 500 to MealUploadResult.UNCONFIRMED,
      302 to MealUploadResult.UNCONFIRMED, 401 to MealUploadResult.DENIED, 403 to MealUploadResult.DENIED,
      404 to MealUploadResult.REJECTED)) {
      val site = Site().apply { post = { status } }
      assertEquals(expected, site.sync())
      assertEquals(1, site.methods.count { it == "POST" })
      assertTrue(site.calls.all { it.getRequestProperty("api-secret") == source.apiSecretSha1 })
    }
  }

  @Test fun `only a verified empty slot and a current durable claim permit submission`() {
    for ((status, expected) in mapOf(401 to MealUploadResult.DENIED, 403 to MealUploadResult.DENIED,
      500 to MealUploadResult.RETRY, 429 to MealUploadResult.RETRY, 302 to MealUploadResult.REJECTED)) {
      val site = Site().apply { readStatus = status }
      assertEquals(expected, site.sync())
      assertEquals(listOf("GET"), site.methods)
    }
    for (body in listOf("[] junk", "[", "null", "[null]", "<html/>", "[" + " ".repeat(70_000) + "]")) {
      val site = Site().apply { readBody = body }
      assertEquals(MealUploadResult.REJECTED, site.sync())
      assertEquals(listOf("GET"), site.methods)
    }
    val site = Site()
    assertEquals(MealUploadResult.RETRY, site.sync(before = { false }))
    assertEquals(listOf("GET"), site.methods)
    var active = true
    site.sync(current = { active }, before = { active = false; true })
    assertEquals(listOf("GET", "GET"), site.methods)
    active = true
    site.post = { active = false; 200 }
    assertEquals(MealUploadResult.UNCONFIRMED, site.sync(current = { active }))
    assertEquals(listOf("GET", "GET", "GET", "POST"), site.methods)
  }

  @Test fun `invalid input and disabled writes fail before network access`() {
    val site = Site()
    for (address in listOf("http://example.invalid", "https://a@example.invalid", "https://example.invalid?token=X",
      "https://example.invalid#hash", "https://example.invalid/../bad", "https://example.invalid/%2e%2e/bad", "bad url")) {
      assertEquals(MealUploadResult.REJECTED, site.sync(config = source.copy(baseUrl = address)))
    }
    assertEquals(MealUploadResult.REJECTED, site.sync(config = source.copy(apiSecretSha1 = "")))
    assertEquals(MealUploadResult.REJECTED, site.sync(entry.copy(id = "not a uuid")))
    assertEquals(MealUploadResult.REJECTED, site.sync(entry.copy(grams = Double.NaN)))
    assertEquals(MealUploadResult.REJECTED, site.sync(entry.copy(state = MealState.LOCAL)))
    assertEquals(MealUploadResult.RETRY, site.sync(current = { false }))
    assertTrue(site.calls.isEmpty())
  }

  @Test fun `source switch during connection setup prevents sending the meal body`() {
    val site = Site()
    val result = site.sync(current = { site.calls.size < 2 })
    assertEquals(MealUploadResult.UNCONFIRMED, result)
    assertEquals(listOf("GET", "POST"), site.methods)
    assertEquals(0, site.calls.last().getOutputStream().size())
    assertTrue(site.calls.last().closed)
    assertEquals(0, site.rows.length())
  }
}
