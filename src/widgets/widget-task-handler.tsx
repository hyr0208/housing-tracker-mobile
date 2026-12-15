'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { MyTurnAndroidRowWidget, MyTurnAndroidWidget } from './my-turn-android-widget';
import { EMPTY_WIDGET_SNAPSHOT, type WidgetSnapshot } from './widget-snapshot';

export const WIDGET_SNAPSHOT_KEY = 'housing-tracker.widget-snapshot';
// 화면을 덜 차지하도록 작은(2×2) 위젯과 가로 한 줄(4×1) 위젯 두 가지를 둔다. 작은 위젯은 순번·예상 시기만 보여준다.
export const WIDGET_NAMES = ['MyTurnSmall', 'MyTurn'] as const;

// 앱이 꺼져 있을 때 안드로이드가 위젯을 그려 달라고 하면, 앱이 마지막으로 저장해 둔 값으로 그린다.
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetAction !== 'WIDGET_ADDED' && props.widgetAction !== 'WIDGET_UPDATE' && props.widgetAction !== 'WIDGET_RESIZED') return;
  let snapshot: WidgetSnapshot = EMPTY_WIDGET_SNAPSHOT;
  try {
    const stored = await AsyncStorage.getItem(WIDGET_SNAPSHOT_KEY);
    if (stored) snapshot = JSON.parse(stored) as WidgetSnapshot;
  } catch {
    // 저장된 값이 없거나 깨졌으면 빈 위젯을 보여준다.
  }
  props.renderWidget(renderMyTurnWidget(props.widgetInfo.widgetName, snapshot));
}

export function renderMyTurnWidget(widgetName: string, snapshot: WidgetSnapshot) {
  return widgetName === 'MyTurnSmall' ? <MyTurnAndroidWidget {...snapshot} compact /> : <MyTurnAndroidRowWidget {...snapshot} />;
}
