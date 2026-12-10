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

struct AtlasGlass: ViewModifier {
    let circle: Bool
    var interactive = false
    @Environment(\.accessibilityReduceTransparency) var reduceTransparency
    @Environment(\.colorScheme) var scheme

    @ViewBuilder func body(content: Content) -> some View {
        if reduceTransparency {
            content.background(scheme == .dark ? Color(red: 0.12, green: 0.14, blue: 0.20) : .white, in: Capsule())
                .overlay(Capsule().strokeBorder(.primary.opacity(0.13), lineWidth: 1).allowsHitTesting(false))
        } else {
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                if circle { content.glassEffect(.regular.interactive(interactive), in: Circle()) }
                else { content.glassEffect(.regular.interactive(interactive), in: Capsule()) }
            } else {
                fallback(content)
            }
            #else
            fallback(content)
            #endif
        }
    }

    private func fallback(_ content: Content) -> some View {
        content.background(.regularMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(scheme == .dark ? 0.14 : 0.72), lineWidth: 1).allowsHitTesting(false))
            .shadow(color: AtlasTheme.midnight.opacity(0.12), radius: 13, x: 0, y: 7)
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

struct AtlasDock: View {
    @Binding var selected: AtlasTab
    @Namespace var selection
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @Environment(\.colorScheme) var scheme

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AtlasTab.allCases) { tab in
                Button {
                    if reduceMotion { selected = tab }
                    else { withAnimation(.spring(response: 0.33, dampingFraction: 0.79)) { selected = tab } }
                } label: {
                    VStack(spacing: 5) {
                        Image(systemName: tab.icon).font(.system(size: 17, weight: .semibold)).frame(height: 19)
                        Text(tab.name).font(.system(size: 9, weight: selected == tab ? .bold : .medium))
                            .lineLimit(1).minimumScaleFactor(0.78)
                    }
                    .foregroundStyle(selected == tab ? (scheme == .dark ? AtlasTheme.sky : AtlasTheme.brand) : Color.secondary)
                    .frame(maxWidth: .infinity, minHeight: 47)
                    .background {
                        if selected == tab {
                            Capsule().fill((scheme == .dark ? AtlasTheme.sky : AtlasTheme.brand).opacity(0.14))
                                .matchedGeometryEffect(id: "atlasActiveTab", in: selection)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.name)
                .accessibilityIdentifier("atlasTab-\(tab.id)")
                .accessibilityAddTraits(selected == tab ? [.isSelected] : [])
            }
        }
        .padding(5)
        .background {
            Color.clear.modifier(AtlasGlass(circle: false)).allowsHitTesting(false)
        }
        .frame(maxWidth: 500)
        .padding(.horizontal, 15)
        .padding(.top, 5)
        .padding(.bottom, 3)
    }
}

struct AtlasRoundAction: View {
    let symbol: String
    let label: String
    var identifier: String = ""
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .semibold))
                .frame(width: 46, height: 46)
                .background {
                    Color.clear.modifier(AtlasGlass(circle: true)).allowsHitTesting(false)
                }
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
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
            .toolbar(.hidden, for: .tabBar)
    }
}
