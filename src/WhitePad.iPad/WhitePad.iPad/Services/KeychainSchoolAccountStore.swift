import Foundation
import Security

/// Keeps school sign-in accounts (SchoolSignIn.swift) in the keychain, one per
/// server, on this iPad only (not in backups or iCloud Keychain).
@MainActor
final class KeychainSchoolAccountStore: SchoolAccountStore {
    private static let service = "com.whitepad.ipad.school-account"
    /// In-memory cache so UI views (e.g. NativeWhiteboardView's More menu) never
    /// perform synchronous Keychain XPC round-trips on the main thread during drawing.
    private var cache: [String: SchoolAccount?] = [:]

    func account(for server: URL) -> SchoolAccount? {
        let key = SchoolSignIn.serverKey(server)
        if let cached = cache[key] {
            return cached
        }

        var query = Self.query(for: server)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data {
            let decoded = try? JSONDecoder().decode(SchoolAccount.self, from: data)
            cache.updateValue(decoded, forKey: key)
            return decoded
        }
        if status == errSecItemNotFound {
            cache.updateValue(nil, forKey: key)
        }
        // Transient errors such as errSecInteractionNotAllowed while locked are not cached
        // as signed-out so a later unlocked read still finds the stored account.
        return nil
    }

    func save(_ account: SchoolAccount, for server: URL) {
        guard let data = try? JSONEncoder().encode(account) else { return }
        remove(for: server)
        var item = Self.query(for: server)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        if SecItemAdd(item as CFDictionary, nil) == errSecSuccess {
            cache[SchoolSignIn.serverKey(server)] = account
        }
    }

    func remove(for server: URL) {
        SecItemDelete(Self.query(for: server) as CFDictionary)
        cache.updateValue(nil, forKey: SchoolSignIn.serverKey(server))
    }

    private static func query(for server: URL) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: SchoolSignIn.serverKey(server),
        ]
    }
}
