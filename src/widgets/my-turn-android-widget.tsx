'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import { FlexWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetSnapshot } from './widget-snapshot';

// 안드로이드 홈 화면 위젯. 누르면 앱을 연다.
export function MyTurnAndroidWidget({ complexName, rank, estimate, detail }: WidgetSnapshot) {
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: '#e1f2ea', borderRadius: 22, padding: 16, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'column', width: 'match_parent' }}>
        <FlexWidget style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent' }}>
          <TextWidget text="내 차례" style={{ fontSize: 12, fontWeight: 'bold', color: '#5d8a79' }} />
          <TextWidget text={detail} style={{ fontSize: 12, fontWeight: '600', color: '#5d8a79' }} />
        </FlexWidget>
        <TextWidget text={complexName} maxLines={1} truncate="END" style={{ fontSize: 14, fontWeight: 'bold', color: '#246b57', marginTop: 4 }} />
      </FlexWidget>
      <FlexWidget style={{ flexDirection: 'column', width: 'match_parent' }}>
        <TextWidget text={rank} style={{ fontSize: 36, fontWeight: '800', color: '#246b57' }} />
        <TextWidget text={estimate} maxLines={2} truncate="END" style={{ fontSize: 12, fontWeight: '600', color: '#5d8a79' }} />
      </FlexWidget>
    </FlexWidget>
  );
}
