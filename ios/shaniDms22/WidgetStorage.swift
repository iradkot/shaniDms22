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

    init(session: String, payload: Data) {
        self.session = session
        self.id = UUID()
        self.payload = payload
    }
}

// The containing app and the timeline provider are separate processes. Keep
// the network request outside the lock and compare the record again on return.
@objc(WidgetStorage)
public final class WidgetStorage: NSObject {
    private static let group = "group.com.shanidms22.widgets"
    private static let files = FileManager.default
    private static var active: (source: WidgetSource, revision: Double)?
    private static let key: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.shanidms22.widgets.source",
        kSecAttrAccount as String: "current",
        kSecAttrAccessGroup as String: group
    ]

    private static func locked<T>(_ body: (URL) -> T) -> T? {
        guard let root = files.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
        let fd = open(root.appendingPathComponent("widget.lock").path, O_CREAT | O_RDWR | O_EXLOCK, 0o600)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        return body(root.appendingPathComponent("widget-v1.json"))
    }

    private static func read(_ url: URL) -> WidgetRecord? {
        guard let data = try? Data(contentsOf: url), data.count < 128 * 1024 else { return nil }
        return try? JSONDecoder().decode(WidgetRecord.self, from: data)
    }

    private static func save(_ record: WidgetRecord, to url: URL) -> Bool {
        guard record.payload.count <= 80 * 1024 else { return false }
        do {
            var location = url
            try JSONEncoder().encode(record).write(to: location, options: [.atomic, .completeFileProtection])
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try location.setResourceValues(flags)
            return true
        } catch {
            try? files.removeItem(at: url)
            return false
        }
    }

    private static func storedSource() -> WidgetSource? {
        var query = key
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(WidgetSource.self, from: data)
    }

    private static func store(_ source: WidgetSource) -> Bool {
        guard let data = try? JSONEncoder().encode(source) else { return false }
        var item = key
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    private static func erase(_ url: URL) -> Bool {
        let status = SecItemDelete(key as CFDictionary)
        do {
            try files.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            // An absent snapshot is already clear.
        } catch {
            return false
        }
        return status == errSecSuccess || status == errSecItemNotFound
    }

    @objc(configure:credential:scope:revision:)
    public static func configure(_ baseUrl: String, credential: String, scope: String, revision: Double) {
        let proposed = WidgetSource(baseUrl: baseUrl, credential: credential, scope: scope, session: UUID().uuidString)
        let changed = locked { url -> Bool in
            if let existing = storedSource(), existing.matches(proposed) {
                active = (existing, revision)
                return false
            }
            active = (proposed, revision)
            let hadData = files.fileExists(atPath: url.path)
            _ = erase(url)
            return hadData
        }
        if changed == true { WidgetCenter.shared.reloadAllTimelines() }
    }

    @objc(hasWidgets:)
    public static func hasWidgets(_ reply: @escaping (Bool) -> Void) {
        guard #available(iOS 17, *) else { reply(false); return }
        WidgetCenter.shared.getCurrentConfigurations { result in
            guard case .success(let widgets) = result else { reply(false); return }
            if widgets.isEmpty { _ = locked { erase($0) } }
            reply(!widgets.isEmpty)
        }
    }

    @objc(publish:revision:)
    public static func publish(_ json: String, revision: Double) {
        let payload = Data(json.utf8)
        guard payload.count <= 80 * 1024, var snapshot = WidgetSnapshot.decode(payload) else { return }
        let updated = locked { url -> Bool in
            guard let current = active, current.revision == revision else { return false }
            let source = current.source
            // Don't provision the extension until a widget is actually installed.
            if storedSource()?.session != source.session {
                guard erase(url), store(source) else { return false }
            }
            if let record = read(url), record.session == source.session,
               let previous = WidgetSnapshot.decode(record.payload) {
                guard previous.generatedAtMs <= snapshot.generatedAtMs else { return false }
                snapshot.retainHistory(from: previous)
            }
            guard let merged = try? JSONEncoder().encode(snapshot) else { return false }
            return save(WidgetRecord(session: source.session, payload: merged), to: url)
        }
        if updated == true { WidgetCenter.shared.reloadAllTimelines() }
    }

    @objc public static func clear() -> Bool {
        let result = locked { url -> Bool in
            active = nil
            return erase(url)
        }
        WidgetCenter.shared.reloadAllTimelines()
        return result == true
    }

    static func load() -> (WidgetRecord, WidgetSource)? {
        locked { url in
            guard let record = read(url), let source = storedSource(),
                  source.session == record.session else { return nil }
            return (record, source)
        } ?? nil
    }

    static func replace(_ expected: WidgetRecord, with payload: Data) -> Bool {
        locked { url in
            guard expected.canReplace(read(url), activeSession: storedSource()?.session) else { return false }
            return save(WidgetRecord(session: expected.session, payload: payload), to: url)
        } == true
    }
}
