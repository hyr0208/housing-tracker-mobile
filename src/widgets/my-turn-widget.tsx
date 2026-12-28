'use no memo';
// 위젯은 앱 화면 밖에서 함수로 그려져서 React Compiler가 넣는 훅(useMemoCache)을 쓸 수 없다.

import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { background, containerBackground, cornerRadius, font, foregroundStyle, frame, lineLimit, padding } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { WidgetSnapshot } from './widget-snapshot';

// iOS 홈 화면 위젯. 안드로이드 위젯과 같이 순번을 크게, 예상 시기는 흰 칩으로 보여준다.
// 'widget' 함수 안에서는 바깥 상수를 못 쓰므로 색도 안에서 정한다.
const MyTurnWidget = (props: WidgetSnapshot, environment: WidgetEnvironment) => {
  'widget';
  const green = '#246b57';
  const accent = '#3f8a72';
  const isSmall = environment.widgetFamily === 'systemSmall';
  const rankNumber = props.rank.replace(/번$/, '');
  // 홈 화면 위젯 오른쪽 숫자 칸. 받아 온 값만 보여주고, 하나도 없으면 예전처럼 집 아이콘을 둔다.
  const stats = [
    { label: '공개 대기', value: props.waitValue ?? '' },
    { label: '공가', value: props.vacancyValue ?? '' },
    { label: '1년 퇴거', value: props.moveOutValue ?? '' },
  ].filter((item) => item.value);
  const smallStats = stats.slice(0, 2);
  // 잠금 화면(직사각형)은 시스템이 한 가지 색으로 칠하므로 글자만 간단히 보여준다.
  if (environment.widgetFamily === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'leading' }), containerBackground('#00000000', 'widget')]}>
        <Text modifiers={[font({ size: 12, weight: 'semibold' }), lineLimit(1)]}>{props.complexName}</Text>
        <HStack spacing={4}>
          <Text modifiers={[font({ size: 20, weight: 'heavy' })]}>{props.rank}</Text>
          <Spacer />
          {props.shortEstimate ? <Text modifiers={[font({ size: 12, weight: 'semibold' }), lineLimit(1)]}>{props.shortEstimate}</Text> : null}
        </HStack>
        {/* 셋째 줄: 왼쪽 공개 대기인원, 오른쪽 공가 호수. 아직 받아 온 값이 없으면 예상 시기 안내를 보여준다. */}
        {props.lockWait || props.lockVacancy ? (
          <HStack spacing={4}>
            <Text modifiers={[font({ size: 11, weight: 'medium' }), lineLimit(1)]}>{props.lockWait ?? ''}</Text>
            <Spacer />
            <Text modifiers={[font({ size: 11, weight: 'medium' }), lineLimit(1)]}>{props.lockVacancy ?? ''}</Text>
          </HStack>
        ) : (
          <Text modifiers={[font({ size: 11, weight: 'medium' }), lineLimit(1)]}>{props.estimate}</Text>
        )}
      </VStack>
    );
  }
  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'topLeading' }),
        containerBackground({ type: 'linearGradient', colors: ['#eef8f3', '#d3ecdf'], startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }, 'widget'),
      ]}
    >
      <HStack spacing={5}>
        <Image systemName="house.fill" size={12} color={accent} />
        <Text modifiers={[font({ size: 12, weight: 'bold' }), foregroundStyle(accent)]}>내 차례</Text>
        <Spacer />
        {!isSmall && stats.length === 0 && props.detail ? (
          <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(accent), padding({ horizontal: 7, vertical: 3 }), background('#ffffffb3'), cornerRadius(8)]}>{props.detail}</Text>
        ) : null}
      </HStack>
      <Text modifiers={[font({ size: 15, weight: 'bold' }), foregroundStyle('#29483d'), lineLimit(1), padding({ top: 6 })]}>{props.complexName}</Text>
      <Spacer />
      <HStack alignment="bottom">
        <VStack alignment="leading" spacing={4}>
          <HStack alignment="center" spacing={0}>
            <HStack alignment="lastTextBaseline" spacing={2}>
              <Text modifiers={[font({ size: 42, weight: 'heavy' }), foregroundStyle(green)]}>{rankNumber}</Text>
              {rankNumber !== '-' ? <Text modifiers={[font({ size: 15, weight: 'bold' }), foregroundStyle(green)]}>번</Text> : null}
            </HStack>
            {isSmall && smallStats.length > 0 ? <Spacer /> : null}
            {isSmall && smallStats.length > 0 ? (
              <VStack alignment="trailing" spacing={3}>
                {smallStats.map((item) => (
                  <Text key={item.label} modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(accent), lineLimit(1)]}>{`${item.label === '공개 대기' ? '대기' : item.label} ${item.value}`}</Text>
                ))}
              </VStack>
            ) : null}
          </HStack>
          <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(green), lineLimit(1), padding({ horizontal: 8, vertical: 4 }), background('#ffffffd9'), cornerRadius(9)]}>{props.estimate}</Text>
        </VStack>
        {!isSmall ? <Spacer /> : null}
        {!isSmall && stats.length > 0 ? (
          <VStack alignment="leading" spacing={6} modifiers={[frame({ width: 138 }), padding({ horizontal: 12, vertical: 10 }), background('#ffffffb3'), cornerRadius(12)]}>
            {stats.map((item) => (
              <HStack key={item.label} spacing={10}>
                <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(accent)]}>{item.label}</Text>
                <Spacer />
                <Text modifiers={[font({ size: 15, weight: 'heavy' }), foregroundStyle(green)]}>{item.value}</Text>
              </HStack>
            ))}
          </VStack>
        ) : null}
        {!isSmall && stats.length === 0 ? <Image systemName="house.fill" size={40} color={green} /> : null}
      </HStack>
    </VStack>
  );
};

export default createWidget('MyTurn', MyTurnWidget);
