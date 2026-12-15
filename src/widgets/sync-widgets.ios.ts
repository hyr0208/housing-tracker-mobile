import MyTurnWidget from './my-turn-widget';
import type { WidgetSnapshot } from './widget-snapshot';

export async function syncWidgets(snapshot: WidgetSnapshot) {
  MyTurnWidget.updateSnapshot(snapshot);
}
