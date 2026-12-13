import type {HomeWidgetId, StoredHomePreferences} from '../personalization';

// The v1 profile and older clients still store the range and insulin slots
// separately. Only the Home UI combines them into one movable section.
export const HOME_SECTIONS = [
  'glucose-graph',
  'daily-overview',
  'weekly-glucose',
  'weekly-insulin',
  'chat',
] as const;
export type HomeSectionId = (typeof HOME_SECTIONS)[number];

const sectionFor = (id: HomeWidgetId): HomeSectionId =>
  id === 'time-in-range' || id === 'daily-insulin' ? 'daily-overview' : id;

export function visibleHomeSections(prefs: StoredHomePreferences) {
  // Filter first so an earlier hidden slot never moves a visible card.
  const visible = prefs.widgetOrder.filter(
    id => !prefs.hiddenWidgets.includes(id),
  );
  return [...new Set(visible.map(sectionFor))];
}

export function toggleHomeSection(
  prefs: StoredHomePreferences,
  id: HomeSectionId,
): StoredHomePreferences {
  const matches = (key: HomeWidgetId) => sectionFor(key) === id;
  const keys = prefs.widgetOrder.filter(matches);
  const visible = keys.filter(key => !prefs.hiddenWidgets.includes(key));
  if (!visible.length) {
    return {
      ...prefs,
      hiddenWidgets: prefs.hiddenWidgets.filter(key => !matches(key)),
    };
  }
  // Keep the visible slot's position when the merged section is shown again.
  const earlierHidden =
    keys.length === 2 && keys[0] !== visible[0] ? keys[0] : undefined;
  return {
    ...prefs,
    hiddenWidgets: [...prefs.hiddenWidgets, ...visible],
    widgetOrder: earlierHidden
      ? [
          ...prefs.widgetOrder.filter(key => key !== earlierHidden),
          earlierHidden,
        ]
      : prefs.widgetOrder,
  };
}

export function reorderHomeSections(
  prefs: StoredHomePreferences,
  order: readonly string[],
): StoredHomePreferences {
  const visible = visibleHomeSections(prefs);
  if (
    order.length !== visible.length ||
    !visible.every(id => order.includes(id))
  ) {
    return prefs;
  }
  const hidden = (key: HomeWidgetId) => prefs.hiddenWidgets.includes(key);
  return {
    ...prefs,
    widgetOrder: [
      ...order.flatMap(id =>
        prefs.widgetOrder.filter(key => !hidden(key) && sectionFor(key) === id),
      ),
      ...prefs.widgetOrder.filter(hidden),
    ],
  };
}
