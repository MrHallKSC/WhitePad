import Foundation
import Security

/// Keeps school sign-in accounts (SchoolSignIn.swift) in the keychain, one per
/// server, on this iPad only (not in backups or iCloud Keychain).
@MainActor
final class KeychainSchoolAccountStore: SchoolAccountStore {
    private static let service = "com.whitepad.ipad.school-account"

    func account(for server: URL) -> SchoolAccount? {
        var query = Self.query(for: server)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else {
            return nil
        }
        return try? JSONDecoder().decode(SchoolAccount.self, from: data)
    }

    func save(_ account: SchoolAccount, for server: URL) {
        guard let data = try? JSONEncoder().encode(account) else { return }
        remove(for: server)
        var item = Self.query(for: server)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    func remove(for server: URL) {
        SecItemDelete(Self.query(for: server) as CFDictionary)
    }

    private static func query(for server: URL) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: SchoolSignIn.serverKey(server),
        ]
    }
}
