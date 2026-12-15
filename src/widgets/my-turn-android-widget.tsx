'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import { FlexWidget, ImageWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetSnapshot } from './widget-snapshot';

// 안드로이드 홈 화면 위젯. 홈 카드처럼 순번을 크게, 예상 시기는 흰 칩으로 보여준다.
// 어디를 눌러도 앱을 열도록 안쪽 영역에도 OPEN_APP을 단다.
// 작은(2×2) 위젯은 대기인원 칩 대신 집 그림을 머리글에 두고, 순번을 더 크게 보여준다.
export function MyTurnAndroidWidget({ complexName, rank, estimate, detail, compact = false }: WidgetSnapshot & { compact?: boolean }) {
  const rankNumber = rank.replace(/번$/, '');
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', borderRadius: 24, padding: 14, flexDirection: 'column', justifyContent: 'space-between', backgroundGradient: { from: '#eef8f3', to: '#d3ecdf', orientation: 'TL_BR' } }}
    >
      <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'column', width: 'match_parent' }}>
      <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: 'match_parent' }}>
        <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'center' }}>
          <ImageWidget image={require('../../assets/images/widget-icon.png')} imageWidth={18} imageHeight={18} radius={5} />
          <TextWidget text="내 차례" style={{ fontSize: 12, fontWeight: 'bold', color: '#3f8a72', marginLeft: 6 }} />
        </FlexWidget>
        {compact ? <ImageWidget image={require('../../assets/images/widget-house.png')} imageWidth={30} imageHeight={29} /> : detail ? <TextWidget text={detail} style={{ fontSize: 11, fontWeight: '600', color: '#3f8a72', backgroundColor: 'rgba(255, 255, 255, 0.7)', borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }} /> : <TextWidget text="" style={{ fontSize: 1 }} />}
      </FlexWidget>
      <TextWidget text={complexName} maxLines={1} truncate="END" style={{ fontSize: 15, fontWeight: 'bold', color: '#29483d', marginTop: 8 }} />
      </FlexWidget>
      <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', width: 'match_parent' }}>
        <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'column' }}>
          <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <TextWidget text={rankNumber} style={{ fontSize: compact ? 58 : 44, fontWeight: '800', color: '#246b57' }} />
            {rankNumber !== '-' ? <TextWidget text="번" style={{ fontSize: compact ? 18 : 15, fontWeight: 'bold', color: '#246b57', marginLeft: 2, marginBottom: compact ? 10 : 7 }} /> : <TextWidget text="" style={{ fontSize: 1 }} />}
          </FlexWidget>
          <TextWidget text={estimate} maxLines={1} truncate="END" style={{ fontSize: 11, fontWeight: 'bold', color: '#246b57', backgroundColor: 'rgba(255, 255, 255, 0.85)', borderRadius: 9, paddingHorizontal: 8, paddingVertical: 4 }} />
        </FlexWidget>
        {compact ? <TextWidget text="" style={{ fontSize: 1 }} /> : <ImageWidget image={require('../../assets/images/widget-house.png')} imageWidth={48} imageHeight={46} />}
      </FlexWidget>
    </FlexWidget>
  );
}

// 가로 한 줄(4×1) 위젯. 화면을 덜 차지하도록 단지명·예상 시기는 왼쪽에, 순번은 오른쪽에 크게 둔다.
export function MyTurnAndroidRowWidget({ complexName, rank, estimate }: WidgetSnapshot) {
  const rankNumber = rank.replace(/번$/, '');
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', borderRadius: 22, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundGradient: { from: '#eef8f3', to: '#d3ecdf', orientation: 'TL_BR' } }}
    >
      <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
        <ImageWidget image={require('../../assets/images/widget-house.png')} imageWidth={30} imageHeight={29} />
        <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'column', marginLeft: 10, flex: 1 }}>
          <TextWidget text={complexName} maxLines={1} truncate="END" style={{ fontSize: 14, fontWeight: 'bold', color: '#29483d' }} />
          <TextWidget text={estimate} maxLines={1} truncate="END" style={{ fontSize: 11, fontWeight: '600', color: '#3f8a72', marginTop: 2 }} />
        </FlexWidget>
      </FlexWidget>
      <FlexWidget clickAction="OPEN_APP" style={{ flexDirection: 'row', alignItems: 'flex-end', marginLeft: 8 }}>
        <TextWidget text={rankNumber} style={{ fontSize: 32, fontWeight: '800', color: '#246b57' }} />
        {rankNumber !== '-' ? <TextWidget text="번" style={{ fontSize: 13, fontWeight: 'bold', color: '#246b57', marginLeft: 2, marginBottom: 5 }} /> : <TextWidget text="" style={{ fontSize: 1 }} />}
      </FlexWidget>
    </FlexWidget>
  );
}
