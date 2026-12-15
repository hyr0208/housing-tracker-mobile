import { Platform } from 'react-native';

// 안드로이드 홈 화면 위젯은 앱 화면과 따로 JS로 그려서, Expo Router보다 먼저 등록해야 한다.
if (Platform.OS === 'android') {
  const { registerWidgetTaskHandler } = require('react-native-android-widget') as typeof import('react-native-android-widget');
  const { widgetTaskHandler } = require('./src/widgets/widget-task-handler') as typeof import('./src/widgets/widget-task-handler');
  registerWidgetTaskHandler(widgetTaskHandler);
}

import 'expo-router/entry';
