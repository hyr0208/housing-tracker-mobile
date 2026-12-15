'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { MyTurnAndroidWidget } from './my-turn-android-widget';
import { EMPTY_WIDGET_SNAPSHOT, type WidgetSnapshot } from './widget-snapshot';

export const WIDGET_SNAPSHOT_KEY = 'housing-tracker.widget-snapshot';
// 아이폰처럼 작은·중간 두 가지 위젯을 둔다. 안드로이드 칸은 세로가 길어서 정사각형에 가까운 3×2를 작은 위젯으로, 4×2를 중간 위젯으로 한다. 작은 위젯은 순번·예상 시기만 보여준다.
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
  props.renderWidget(<MyTurnAndroidWidget {...snapshot} compact={props.widgetInfo.widgetName === 'MyTurnSmall'} />);
}
