import Testing
@testable import T3Code

@Suite("Settings version metadata")
struct SettingsVersionMetadataTests {
    @Test
    func formatsAppVersionAndBuild() {
        let info: [String: Any] = [
            "CFBundleShortVersionString": "1.2.3",
            "CFBundleVersion": "456",
        ]

        #expect(SettingsVersionMetadata.appVersionLabel(info: info) == "1.2.3 (456)")
        #expect(SettingsVersionMetadata.appVersionLabel(info: nil) == "? (?)")
    }

    @Test
    func formatsActiveAndDisconnectedEnvironmentVersions() {
        #expect(SettingsVersionMetadata.environmentVersionLabel(
            hasActiveEnvironment: true,
            serverVersion: "2.3.4"
        ) == "2.3.4")
        #expect(SettingsVersionMetadata.environmentVersionLabel(
            hasActiveEnvironment: true,
            serverVersion: nil
        ) == "Unknown")
        #expect(SettingsVersionMetadata.environmentVersionLabel(
            hasActiveEnvironment: false,
            serverVersion: "2.3.4"
        ) == "Not connected")
    }
}
