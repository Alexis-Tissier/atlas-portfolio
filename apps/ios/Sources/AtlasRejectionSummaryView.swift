import SwiftUI

struct AtlasRejectionSummaryView: View {
    let summary: AtlasRejectionSummary
    var body: some View {
        DisclosureGroup {
            ForEach(summary.items) { item in
                VStack(alignment: .leading, spacing: 4) {
                    LabeledContent(item.reason.title, value: String(item.count))
                        .font(.subheadline)
                    Text(item.reason.nextStep)
                        .font(.footnote).foregroundStyle(.secondary)
                }.padding(.vertical, 4)
            }
            Text("Les saisies restent conservées sur l’iPhone. Elles ne sont pas renvoyées automatiquement.")
                .font(.footnote).foregroundStyle(.secondary)
        } label: {
            LabeledContent("Refusées par le PC", value: String(summary.total))
        }
        .accessibilityIdentifier("atlasSyncRejectionSummary")
    }
}
