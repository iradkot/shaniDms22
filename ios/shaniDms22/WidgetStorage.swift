import Foundation
import Security
import WidgetKit

struct WidgetSource: Codable {
    let baseUrl: String
    let credential: String
    let scope: String
    let session: String

    func matches(_ other: WidgetSource) -> Bool {
        scope == other.scope && baseUrl == other.baseUrl && credential == other.credential
    }
}

struct WidgetRecord: Codable {
    let session: String
    let id: UUID
    let payload: Data

    func canReplace(_ current: WidgetRecord?, activeSession: String?) -> Bool {
        current?.id == id && current?.session == session && session == activeSession
    }

    init(session: String, payload: Data, id: UUID = UUID()) {
        self.session = session
        self.id = id
        self.payload = payload
    }
}

// A single device-only item makes the source and its data inseparable.
// Labels contain random versions only. No health data goes in attributes.
struct WidgetEnvelope: Codable {
    let source: WidgetSource
    let id: UUID
    let snapshot: WidgetSnapshot
    // Both executables live inside the same installed .app. An update or
    // reinstall can change its container before the host next runs.
    var installation: String = WidgetEnvelope.container(of: Bundle.main.bundleURL)

    static func container(of bundle: URL) -> String {
        var app = bundle
        if bundle.pathExtension == "appex" {
            app = bundle.deletingLastPathComponent().deletingLastPathComponent()
        }
        return app.deletingLastPathComponent().lastPathComponent
    }

    func serialized() throws -> Data {
        let data = try JSONEncoder().encode(self)
        return try (data as NSData).compressed(using: .zlib) as Data
    }

    static func decode(_ data: Data) -> Self? {
        guard !data.isEmpty, data.count <= 16_384,
              let raw = try? (data as NSData).decompressed(using: .zlib) as Data,
              raw.count <= 80 * 1024,
              let value = try? JSONDecoder().decode(Self.self, from: raw),
              value.installation == container(of: Bundle.main.bundleURL),
              value.snapshot.version == 1 else { return nil }
        return value
    }

    var record: WidgetRecord? {
        guard let payload = try? JSONEncoder().encode(snapshot),
              WidgetSnapshot.decode(payload) != nil else { return nil }
        return WidgetRecord(session: source.session, payload: payload, id: id)
    }
}

@objc(WidgetStorage)
public final class WidgetStorage: NSObject {
    private static let hostLock = NSLock()
    private static var active: (source: WidgetSource, revision: Double)?
    private static var key: [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "ShaniWidgetKeychainGroup") as? String,
              group.hasSuffix(".com.shanidms22.widgetdata"), !group.contains("$") else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.shanidms22.widgets.snapshot",
            kSecAttrAccount as String: "current",
            kSecAttrAccessGroup as String: group,
            kSecAttrSynchronizable as String: false
        ]
    }

    private static func locked<T>(_ body: () -> T) -> T {
        hostLock.lock()
        defer { hostLock.unlock() }
        return body()
    }

    private static func read() -> WidgetEnvelope? {
        guard var query = key else { return nil }
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return WidgetEnvelope.decode(data)
    }

    private static func save(_ envelope: WidgetEnvelope, replacing id: UUID?) -> Bool {
        guard var query = key, let bytes = try? envelope.serialized(), bytes.count <= 16_384 else { return false }
        let fields: [String: Any] = [
            kSecAttrLabel as String: envelope.id.uuidString,
            kSecValueData as String: bytes,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        if let id {
            // Match the version as part of the atomic update. An in-flight
            // extension request must never recreate a deleted item.
            query[kSecAttrLabel as String] = id.uuidString
            return SecItemUpdate(query as CFDictionary, fields as CFDictionary) == errSecSuccess
        }
        query.merge(fields) { _, value in value }
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    private static func erase() -> Bool {
        guard let key else { return false }
        let status = SecItemDelete(key as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    // Keychain items may outlive an installation. The host's private marker
    // disappears with its sandbox. Never resume an earlier installation's session.
    private static func sameInstall(_ session: String) -> Bool {
        UserDefaults.standard.string(forKey: "widgetSession") == session
    }

    @objc(configure:credential:scope:revision:)
    public static func configure(_ baseUrl: String, credential: String, scope: String, revision: Double) {
        let proposed = WidgetSource(baseUrl: baseUrl, credential: credential, scope: scope, session: UUID().uuidString)
        let changed = locked {
            let previous = read()
            if let source = previous?.source, sameInstall(source.session), source.matches(proposed) {
                active = (source, revision)
                return false
            }
            active = nil
            guard erase() else { return true }
            active = (proposed, revision)
            UserDefaults.standard.set(proposed.session, forKey: "widgetSession")
            return previous != nil
        }
        if changed { WidgetCenter.shared.reloadAllTimelines() }
    }

    @objc(hasWidgets:)
    public static func hasWidgets(_ reply: @escaping (Bool) -> Void) {
        guard #available(iOS 17, *) else { reply(false); return }
        WidgetCenter.shared.getCurrentConfigurations { result in
            guard case .success(let widgets) = result else { reply(false); return }
            if widgets.isEmpty { _ = locked { erase() } }
            reply(!widgets.isEmpty)
        }
    }

    @objc(publish:revision:)
    public static func publish(_ json: String, revision: Double) {
        let payload = Data(json.utf8)
        guard payload.count <= 80 * 1024, let value = WidgetSnapshot.decode(payload) else { return }
        let updated = locked {
            guard let current = active, current.revision == revision else { return false }
            // Retry if WidgetKit completed a refresh between the host read and write.
            for _ in 0..<2 {
                let existing = read()
                var snapshot = value
                if let existing {
                    guard existing.source.session == current.source.session,
                          existing.snapshot.generatedAtMs <= snapshot.generatedAtMs else { return false }
                    snapshot.retainHistory(from: existing.snapshot)
                }
                let item = WidgetEnvelope(source: current.source, id: UUID(), snapshot: snapshot)
                if save(item, replacing: existing?.id) { return true }
            }
            return false
        }
        if updated { WidgetCenter.shared.reloadAllTimelines() }
    }

    @objc public static func clear() -> Bool {
        let result = locked {
            active = nil
            UserDefaults.standard.removeObject(forKey: "widgetSession")
            return erase()
        }
        WidgetCenter.shared.reloadAllTimelines()
        return result
    }

    static func load() -> (WidgetRecord, WidgetSource)? {
        guard let stored = read(), let record = stored.record else { return nil }
        return (record, stored.source)
    }

    static func replace(_ expected: WidgetRecord, with payload: Data) -> Bool {
        guard let current = read(),
              expected.canReplace(current.record, activeSession: current.source.session),
              let snapshot = WidgetSnapshot.decode(payload) else { return false }
        let replacement = WidgetEnvelope(source: current.source, id: UUID(), snapshot: snapshot)
        return save(replacement, replacing: expected.id)
    }
}
