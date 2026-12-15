'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, frame, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { WidgetSnapshot } from './widget-snapshot';

// iOS 홈 화면 위젯. 'widget' 함수 안에서는 바깥 상수를 못 쓰므로 색도 안에서 정한다.
const MyTurnWidget = (props: WidgetSnapshot, environment: WidgetEnvironment) => {
  'widget';
  const green = '#246b57';
  const muted = '#5d8a79';
  const isSmall = environment.widgetFamily === 'systemSmall';
  return (
    <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'topLeading' }), containerBackground('#e1f2ea', 'widget')]}>
      <HStack>
        <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(muted)]}>내 차례</Text>
        <Spacer />
        {!isSmall && props.detail ? <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted)]}>{props.detail}</Text> : null}
      </HStack>
      <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundStyle(green), lineLimit(1)]}>{props.complexName}</Text>
      <Spacer />
      <Text modifiers={[font({ size: isSmall ? 34 : 40, weight: 'heavy' }), foregroundStyle(green)]}>{props.rank}</Text>
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted), lineLimit(2)]}>{props.estimate}</Text>
    </VStack>
  );
};

export default createWidget('MyTurn', MyTurnWidget);
