'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestWidgetUpdate } from 'react-native-android-widget';
import { MyTurnAndroidWidget } from './my-turn-android-widget';
import { WIDGET_NAMES, WIDGET_SNAPSHOT_KEY } from './widget-task-handler';
import type { WidgetSnapshot } from './widget-snapshot';

// 앱이 꺼져 있을 때도 위젯이 같은 값을 그리도록 저장해 두고, 지금 놓인 위젯은 바로 다시 그린다.
export async function syncWidgets(snapshot: WidgetSnapshot) {
  await AsyncStorage.setItem(WIDGET_SNAPSHOT_KEY, JSON.stringify(snapshot));
  for (const widgetName of WIDGET_NAMES) {
    await requestWidgetUpdate({ widgetName, renderWidget: () => <MyTurnAndroidWidget {...snapshot} compact={widgetName === 'MyTurnSmall'} /> });
  }
}
