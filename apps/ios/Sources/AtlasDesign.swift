import SwiftUI

enum AtlasTheme {
    static let brand = Color(red: 0.21, green: 0.28, blue: 0.79)
    static let midnight = Color(red: 0.06, green: 0.09, blue: 0.21)
    static let sky = Color(red: 0.64, green: 0.81, blue: 1)
    static let lime = Color(red: 0.72, green: 0.98, blue: 0.79)
}

struct AtlasBackground: View {
    @Environment(\.colorScheme) var scheme
    var body: some View {
        ZStack {
            (scheme == .dark ? Color(red: 0.065, green: 0.077, blue: 0.12) : Color(red: 0.958, green: 0.968, blue: 0.989))
            RadialGradient(colors: [AtlasTheme.brand.opacity(scheme == .dark ? 0.22 : 0.13), .clear], center: .topTrailing, startRadius: 0, endRadius: 390)
            RadialGradient(colors: [Color.cyan.opacity(scheme == .dark ? 0.12 : 0.08), .clear], center: .bottomLeading, startRadius: 0, endRadius: 310)
        }.ignoresSafeArea()
    }
}

struct AtlasSurface: ViewModifier {
    @Environment(\.colorScheme) var scheme
    var radius: CGFloat = 24
    func body(content: Content) -> some View {
        content.background {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(scheme == .dark ? Color(red: 0.126, green: 0.147, blue: 0.216) : Color.white)
                .overlay {
                    RoundedRectangle(cornerRadius: radius, style: .continuous)
                        .strokeBorder(scheme == .dark ? .white.opacity(0.10) : AtlasTheme.brand.opacity(0.095), lineWidth: 1)
                }
                .shadow(color: AtlasTheme.midnight.opacity(scheme == .dark ? 0.15 : 0.06), radius: 11, x: 0, y: 6)
        }
    }
}

enum AtlasTab: Int, CaseIterable, Identifiable {
    case home, positions, transactions, performance, budget
    var id: Int { rawValue }
    var name: String {
        switch self {
        case .home: return "Accueil"
        case .positions: return "Positions"
        case .transactions: return "Transactions"
        case .performance: return "Performance"
        case .budget: return "Budget"
        }
    }
    var icon: String {
        switch self {
        case .home: return "house.fill"
        case .positions: return "chart.pie.fill"
        case .transactions: return "arrow.left.arrow.right"
        case .performance: return "chart.line.uptrend.xyaxis"
        case .budget: return "wallet.bifold.fill"
        }
    }
}

struct AtlasGlyph: View {
    let icon: String
    var tint: Color = AtlasTheme.brand
    var size: CGFloat = 39
    @Environment(\.colorScheme) var scheme

    var body: some View {
        Image(systemName: icon)
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(scheme == .dark ? tint.opacity(0.92) : tint)
            .frame(width: size, height: size)
            .background(tint.opacity(scheme == .dark ? 0.19 : 0.10), in: RoundedRectangle(cornerRadius: size * 0.35))
            .accessibilityHidden(true)
    }
}

struct AtlasScreenLead: View {
    let kicker: String
    let heading: String
    let hint: String
    let icon: String

    var body: some View {
        HStack(spacing: 15) {
            VStack(alignment: .leading, spacing: 6) {
                Text(kicker).font(.caption2.weight(.bold)).tracking(1.7)
                    .foregroundStyle(.secondary)
                Text(heading).font(.system(.largeTitle, design: .rounded, weight: .bold)).accessibilityAddTraits(.isHeader)
                if !hint.isEmpty { Text(hint).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 4)
            AtlasGlyph(icon: icon, size: 49)
        }
        .padding(.horizontal, 2).padding(.bottom, 4)
        .listRowInsets(.init(top: 5, leading: 4, bottom: 8, trailing: 4))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }
}

extension View {
    func atlasList() -> some View {
        self.listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background { AtlasBackground() }
            .toolbarBackground(.hidden, for: .navigationBar)
    }
}

struct AtlasFilterLabel: View {
    let title: String, icon: String
    var selected = false

    var body: some View {
        let label = Label(title, systemImage: icon)
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .foregroundStyle(selected ? AtlasTheme.brand : Color.primary)
            .padding(.horizontal, 12).frame(minHeight: 40)

        if #available(iOS 26, *) {
            label.glassEffect(.regular.interactive(), in: .capsule)
        } else {
            label.background(selected ? AtlasTheme.brand.opacity(0.13) : Color.primary.opacity(0.065), in: Capsule())
        }
    }
}
