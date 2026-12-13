import SwiftUI

@main
struct WhitePadApp: App {
    @StateObject private var appRouter = AppRouter(accounts: KeychainSchoolAccountStore())

    var body: some Scene {
        WindowGroup {
            AppRootView()
                .environmentObject(appRouter)
                .onOpenURL { url in
                    appRouter.handleIncomingURL(url)
                }
        }
    }
}
