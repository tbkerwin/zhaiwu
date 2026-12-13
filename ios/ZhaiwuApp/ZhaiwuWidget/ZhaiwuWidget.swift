import WidgetKit
import SwiftUI

// 与 JS 侧约定的汇总数据结构（JSON 存 App Group 共享 UserDefaults）
struct WidgetSummary: Codable {
    var month: String = ""
    var income: Double = 0
    var expense: Double = 0
    var balance: Double = 0
    var pressure: Int = 0
    var tier: String = "safe"
    var debt: Double = 0
    var updatedAt: Double = 0

    static func load() -> WidgetSummary? {
        guard let defaults = UserDefaults(suiteName: "group.com.tbkerwin.zhaiwu"),
              let raw = defaults.string(forKey: "widget_summary"),
              let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(WidgetSummary.self, from: data)
    }
}

struct SummaryEntry: TimelineEntry {
    let date: Date
    let summary: WidgetSummary?
}

struct SummaryProvider: TimelineProvider {
    func placeholder(in context: Context) -> SummaryEntry {
        SummaryEntry(date: Date(), summary: WidgetSummary())
    }

    func getSnapshot(in context: Context, completion: @escaping (SummaryEntry) -> Void) {
        completion(SummaryEntry(date: Date(), summary: WidgetSummary.load()))
    }

    // 数据变更由主 App 通过 WidgetCenter.reloadAllTimelines 触发；
    // 另外每小时兜底刷新一次（跨月时日期会更新）
    func getTimeline(in context: Context, completion: @escaping (Timeline<SummaryEntry>) -> Void) {
        let entry = SummaryEntry(date: Date(), summary: WidgetSummary.load())
        let next = Calendar.current.date(byAdding: .hour, value: 1, to: Date())!
        completion(Timeline(entries: [entry], policy: .after(next)))
    }
}

// 压力档位配色
private func tierColor(_ tier: String) -> Color {
    switch tier {
    case "danger": return Color(red: 1.0, green: 0.23, blue: 0.19)   // 红
    case "tight": return Color(red: 1.0, green: 0.58, blue: 0.0)     // 橙
    default: return Color(red: 0.20, green: 0.78, blue: 0.35)        // 绿
    }
}

private func tierLabel(_ tier: String) -> String {
    switch tier {
    case "danger": return "紧张"
    case "tight": return "偏紧"
    default: return "安全"
    }
}

private func money(_ v: Double) -> String {
    let abs = Swift.abs(v)
    let s = abs >= 10000 ? String(format: "%.1f万", abs / 10000) : String(format: "%.0f", abs)
    return (v < 0 ? "-¥" : "¥") + s
}

struct SummaryWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: SummaryEntry

    var body: some View {
        if let s = entry.summary {
            Group {
                if family == .systemMedium {
                    medium(s)
                } else {
                    small(s)
                }
            }
            .containerBackground(.fill.tertiary, for: .widget)
        } else {
            VStack(spacing: 6) {
                Image(systemName: "chart.bar.doc.horizontal")
                    .font(.system(size: 24))
                Text("打开 App 同步数据")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
            .containerBackground(.fill.tertiary, for: .widget)
        }
    }

    // 小组件：压力值为主
    private func small(_ s: WidgetSummary) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("本月压力")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)
                Spacer()
                Image(systemName: "gauge.with.dots.needle.33percent")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("\(s.pressure)")
                    .font(.system(size: 34, weight: .bold, design: .rounded))
                Text(tierLabel(s.tier))
                    .font(.system(size: 11, weight: .semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(tierColor(s.tier).opacity(0.18))
                    .foregroundStyle(tierColor(s.tier))
                    .clipShape(Capsule())
            }
            Spacer(minLength: 0)
            row("收入", s.income, .green)
            row("支出", s.expense, .primary)
        }
        .padding(2)
    }

    // 中组件：压力 + 收支明细
    private func medium(_ s: WidgetSummary) -> some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("本月压力")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(s.pressure)")
                        .font(.system(size: 36, weight: .bold, design: .rounded))
                    Text(tierLabel(s.tier))
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(tierColor(s.tier).opacity(0.18))
                        .foregroundStyle(tierColor(s.tier))
                        .clipShape(Capsule())
                }
                Text("应还 \(money(s.debt))")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .leading, spacing: 8) {
                row("收入", s.income, .green)
                row("支出", s.expense, .primary)
                row("结余", s.balance, s.balance >= 0 ? .green : .red)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func row(_ label: String, _ v: Double, _ color: Color) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
            Spacer()
            Text(money(v))
                .font(.system(size: 13, weight: .semibold, design: .rounded))
                .foregroundStyle(color)
        }
    }
}

struct ZhaiwuSummaryWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ZhaiwuSummaryWidget", provider: SummaryProvider()) { entry in
            SummaryWidgetView(entry: entry)
        }
        .configurationDisplayName("本月收支概览")
        .description("当月收入、支出与经济压力值")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct ZhaiwuWidgetBundle: WidgetBundle {
    var body: some Widget {
        ZhaiwuSummaryWidget()
    }
}
