package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.util.UUID

/** Only RETRY permits an automatic repeat of the submit path. UNCONFIRMED permits reads only. */
internal enum class MealUploadResult { SYNCED, RETRY, DENIED, REJECTED, UNCONFIRMED }

internal enum class MealAccess { ALLOWED, NO_READ, NO_CREATE, DISABLED, UNKNOWN }

/** Resolve the same HTTPS origin and subdirectory for local source isolation and transport. */
internal fun safeMealSite(rawUrl: String): URI? {
  val site = runCatching { URI(rawUrl.trimEnd('/')) }.getOrNull() ?: return null
  return site.takeIf {
    it.scheme.equals("https", true) && !it.host.isNullOrBlank() && it.userInfo == null &&
      it.query == null && it.fragment == null && it.port in -1..65535 && it.normalize() == it &&
      it.path.split('/').none { segment -> segment == "." || segment == ".." || '\\' in segment }
  }
}

/** A Care Portal carb record. No insulin, bolus calculation, Loop attribution or remote command. */
internal object MealNightscout {
  private const val EVENT = "Carb Correction"
  private const val SOURCE = "ShaniDMS"
  private const val MAX_RESPONSE_CHARS = 64 * 1024

  private fun connection(
    config: WidgetSyncConfiguration.Ready,
    address: String,
    open: (URL) -> HttpURLConnection,
  ) = open(URL(address)).apply {
    instanceFollowRedirects = false
    useCaches = false
    connectTimeout = 7000
    readTimeout = 7000
    setRequestProperty("Accept", "application/json")
    setRequestProperty("Cache-Control", "no-cache, no-store")
    // Native connections use the same header for raw subject tokens and SHA1 secrets.
    setRequestProperty("api-secret", config.apiSecretSha1)
  }

  /** User-requested, read-only diagnostic. Older servers may lack the scoped permission API. */
  fun checkAccess(
    config: WidgetSyncConfiguration.Ready,
    stillCurrent: () -> Boolean,
    open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
  ): MealAccess {
    val site = safeMealSite(config.baseUrl) ?: return MealAccess.UNKNOWN
    if (config.apiSecretSha1.isEmpty() || config.apiSecretSha1.any { it.code !in 33..126 }) return MealAccess.UNKNOWN
    fun get(path: String): Pair<Int, JSONObject?> {
      if (!stillCurrent()) return 0 to null
      val c = connection(config, "$site/api/$path", open)
      return try {
        val code = c.responseCode
        code to if (code == 200) readBounded(c)?.let(::JSONObject) else null
      } finally { c.disconnect() }
    }
    return try {
      for (permission in listOf("read", "create")) {
        val (code, response) = get("v2/authorization/debug/check/api:treatments:$permission")
        if (code == 401 || code == 403) {
          return if (permission == "read") MealAccess.NO_READ else MealAccess.NO_CREATE
        }
        if (response?.opt("check") != true) return MealAccess.UNKNOWN
      }
      val (_, status) = get("v1/status.json")
      when {
        status?.opt("apiEnabled") == false || status?.opt("careportalEnabled") == false -> MealAccess.DISABLED
        status?.opt("apiEnabled") == true && status.opt("careportalEnabled") == true -> MealAccess.ALLOWED
        else -> MealAccess.UNKNOWN
      }
    } catch (_: Exception) { MealAccess.UNKNOWN }
  }

  fun sync(
    config: WidgetSyncConfiguration.Ready,
    meal: MealEntry,
    verifyOnly: Boolean,
    stillCurrent: () -> Boolean = { true },
    open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
    beforePost: () -> Boolean,
  ): MealUploadResult {
    val checking = verifyOnly || meal.state == MealState.SENDING || meal.state == MealState.UNCONFIRMED
    val invalid = if (checking) MealUploadResult.UNCONFIRMED else MealUploadResult.REJECTED
    val retry = if (checking) MealUploadResult.UNCONFIRMED else MealUploadResult.RETRY
    if (!checking && meal.state != MealState.QUEUED) return invalid
    if (!validMealGrams(meal.grams) || widgetParseTimestamp(meal.timeMs) == null ||
      runCatching { UUID.fromString(meal.id).toString() }.getOrNull() != meal.id) return invalid

    val site = safeMealSite(config.baseUrl) ?: return invalid
    if (config.apiSecretSha1.isEmpty() || config.apiSecretSha1.any { it.code !in 33..126 }) return invalid

    val stamp = widgetIsoUtc(meal.timeMs)
    val payload = treatment(meal, stamp)
    // Through 15.0.6 v1 upserts by exact created_at + eventType, even with a distinct
    // UUID. Check the whole slot first so a different record is never mistaken for ours.
    val lookup = widgetRangeQuery(site.toString(), "treatments", "created_at", stamp, stamp) +
      "&find%5BeventType%5D=${URLEncoder.encode(EVENT, "UTF-8")}&count=2"

    // Null means a verified empty slot. An unreadable or ambiguous result never authorizes a write.
    fun inspect(): MealUploadResult? {
      if (!stillCurrent()) return retry
      val c = connection(config, lookup, open)
      try {
        when (c.responseCode) {
          200 -> Unit
          401, 403 -> return MealUploadResult.DENIED
          408, 429, in 500..599 -> return MealUploadResult.RETRY
          else -> return MealUploadResult.REJECTED
        }
        val text = readBounded(c) ?: return MealUploadResult.REJECTED
        if (!text.startsWith("[") || !text.endsWith("]")) return MealUploadResult.REJECTED
        val rows = runCatching { JSONArray(text) }.getOrNull() ?: return MealUploadResult.REJECTED
        if (rows.length() == 0 && text.substring(1, text.length - 1).isBlank()) return null
        val row = rows.optJSONObject(0) ?: return MealUploadResult.REJECTED
        return if (rows.length() == 1 && matches(row, meal, payload)) MealUploadResult.SYNCED
        else MealUploadResult.REJECTED
      } finally {
        c.disconnect()
      }
    }

    val found = try { inspect() } catch (_: Exception) { return retry }
    if (found == MealUploadResult.SYNCED) return found
    if (checking) return MealUploadResult.UNCONFIRMED
    if (found != null) return found
    // Commit the in-flight marker before any body bytes can leave this device.
    if (!stillCurrent() || !beforePost()) return MealUploadResult.RETRY
    if (!stillCurrent()) return MealUploadResult.UNCONFIRMED
    val status = try {
      val c = connection(config, "$site/api/v1/treatments", open)
      try {
        val bytes = payload.toString().toByteArray(Charsets.UTF_8)
        c.requestMethod = "POST"
        c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        c.setFixedLengthStreamingMode(bytes.size)
        c.outputStream.use {
          // The connection and TLS handshake may outlive the signed-in session.
          if (!stillCurrent()) return MealUploadResult.UNCONFIRMED
          it.write(bytes)
        }
        c.responseCode
      } finally {
        c.disconnect()
      }
    } catch (_: Exception) { null }
    when (status) {
      401, 403 -> return MealUploadResult.DENIED
      400, 404, 405, 422 -> return MealUploadResult.REJECTED
    }
    // Neither a success echo nor a timeout proves what the database retained.
    val verified = runCatching { inspect() }.getOrNull()
    return if (verified == MealUploadResult.SYNCED) verified else MealUploadResult.UNCONFIRMED
  }

  private fun readBounded(c: HttpURLConnection): String? = c.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
    val buffer = CharArray(MAX_RESPONSE_CHARS + 1)
    var used = 0
    while (used < buffer.size) {
      val n = reader.read(buffer, used, buffer.size - used)
      if (n < 0) break
      used += n
    }
    if (used > MAX_RESPONSE_CHARS) null else String(buffer, 0, used).trim()
  }

  private fun treatment(meal: MealEntry, stamp: String): JSONObject {
    val food = when (meal.kind) {
      MealKind.JUICE -> "Juice"
      MealKind.SMALL -> "Small meal"
      MealKind.MEDIUM -> "Medium meal"
      MealKind.LARGE -> "Large meal"
      MealKind.CUSTOM -> "Meal"
    }
    return JSONObject().apply {
      put("identifier", meal.id)
      put("eventType", EVENT)
      put("enteredBy", SOURCE)
      put("created_at", stamp)
      put("carbs", meal.grams)
      put("foodType", food)
      put("absorptionTime", meal.speed.minutes)
      put("notes", "$food · ${meal.speed.minutes} min absorption")
    }
  }

  private fun matches(row: JSONObject, meal: MealEntry, expected: JSONObject): Boolean =
    row.opt("identifier") == meal.id && row.opt("enteredBy") == SOURCE && row.opt("eventType") == EVENT &&
      row.opt("foodType") == expected.opt("foodType") && row.opt("notes") == expected.opt("notes") &&
      widgetParseTimestamp(row.opt("created_at")) == meal.timeMs &&
      row.optDouble("carbs", Double.NaN) == meal.grams &&
      row.optDouble("absorptionTime", Double.NaN) == meal.speed.minutes.toDouble() &&
      row.opt("isValid") != false && row.opt("deleted") != true && row.isNull("insulin")
}
