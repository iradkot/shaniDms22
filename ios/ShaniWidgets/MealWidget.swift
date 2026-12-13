import SwiftUI
import WidgetKit

struct MealWidgetView: View {
    let entry: WidgetEntry
    private typealias Ink = WidgetStyle

    var body: some View {
        GeometryReader { box in
            let u = min(box.size.width / 30, box.size.height / 14)
            VStack(spacing: u * 0.46) {
                Link(destination: entry.url("meals")) {
                    HStack(spacing: 5) {
                        Image(systemName: "fork.knife").foregroundStyle(Ink.green)
                        Text(entry.text("Recent meals", "ארוחות אחרונות"))
                            .font(.system(size: u * 1.25, weight: .semibold))
                        Spacer()
                        Text(entry.text("Journal", "ליומן")).foregroundStyle(Ink.muted)
                        Image(systemName: "chevron.forward").font(.caption2)
                    }
                }
                Divider().overlay(Ink.line)
                Link(destination: entry.url("meals")) {
                    if let meals = entry.meals, !meals.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(Array(meals.prefix(3).enumerated()), id: \.offset) { _, meal in
                                row(meal, unit: u)
                            }
                        }.frame(maxHeight: .infinity)
                    } else {
                        Text(entry.meals == nil
                            ? entry.text("Open your journal to refresh", "לרענון יש לפתוח את היומן")
                            : entry.text("No entries in the last 24 hours", "אין ארוחות ב־24 השעות האחרונות"))
                            .foregroundStyle(Ink.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                HStack(spacing: u * 0.36) {
                    shortcut("juice", entry.text("Juice", "מיץ"), "10 g", u, Ink.amber)
                    shortcut("small", entry.text("Small", "קטנה"), "20 g", u, Ink.green)
                    shortcut("medium", entry.text("Medium", "בינונית"), "40 g", u, Ink.green)
                    shortcut("large", entry.text("Large", "גדולה"), "60 g", u, Ink.green)
                    shortcut("custom", entry.text("Other", "אחר"), "+", u, Ink.purple)
                }
                .frame(height: u * 3.35)
            }
            .font(.system(size: u, weight: .medium))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.74)
            .padding(.horizontal, u * 1.1).padding(.vertical, u * 0.92)
        }
    }

    private func row(_ meal: WidgetMeal, unit: CGFloat) -> some View {
        HStack(spacing: 6) {
            Circle().fill(Ink.green).frame(width: 5, height: 5)
            Text(Ink.clock(meal.ts))
            Text(Calendar.current.isDate(Date(timeIntervalSince1970: meal.ts / 1000), inSameDayAs: entry.date)
                     ? entry.text("Today", "היום") : entry.text("Yesterday", "אתמול"))
                .foregroundStyle(Ink.muted)
            Spacer()
            Text(Ink.amount(meal.carbs) + " g")
                .foregroundStyle(Ink.green).fontWeight(.semibold)
            Text(entry.text("carbs", "פחמימות")).foregroundStyle(Ink.muted)
        }
        .frame(maxHeight: unit * 2.1)
    }

    private func shortcut(_ name: String, _ title: String, _ value: String,
                          _ unit: CGFloat, _ color: Color) -> some View {
        Link(destination: entry.url("meal-" + name)) {
            VStack(spacing: 1) {
                Text(title).fontWeight(.semibold)
                Text(value).foregroundStyle(color)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RoundedRectangle(cornerRadius: unit).fill(color.opacity(0.12)))
            .overlay(RoundedRectangle(cornerRadius: unit).strokeBorder(color.opacity(0.3), lineWidth: 0.7))
        }
        .accessibilityHint(entry.text("Review before saving to your journal", "בדיקה ואישור לפני שמירה ביומן"))
    }
}
