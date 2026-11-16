import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { useRef, useState } from 'react';
import { Animated as RNAnimated, Dimensions, Easing as RNEasing, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, Keyframe } from 'react-native-reanimated';

const INITIAL_SCALE_FACTOR = Dimensions.get('screen').height / 90;
const DURATION = 600;

// 시작 화면. 네이티브 스플래시(app.json의 expo-splash-screen 설정)가 내려가면 같은 배경 위에
// 한 줄 소개와 앱 이름을 띄워 잠깐 보여준 뒤 서서히 사라진다. 그동안 홈은 뒤에서 데이터를 불러온다.
const SPLASH_HOLD_MS = 1300;

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);
  const content = useRef(new RNAnimated.Value(0)).current;
  const overlay = useRef(new RNAnimated.Value(1)).current;

  const start = () => {
    SplashScreen.hideAsync().finally(() => {
      RNAnimated.sequence([
        RNAnimated.timing(content, { toValue: 1, duration: 320, easing: RNEasing.out(RNEasing.cubic), useNativeDriver: true }),
        RNAnimated.delay(SPLASH_HOLD_MS),
        RNAnimated.timing(overlay, { toValue: 0, duration: 380, easing: RNEasing.inOut(RNEasing.quad), useNativeDriver: true }),
      ]).start(() => setVisible(false));
    });
  };

  if (!visible) return null;

  const rise = content.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  return (
    <RNAnimated.View onLayout={start} pointerEvents="none" style={[styles.splashOverlay, { opacity: overlay }]}>
      <RNAnimated.View style={[styles.splashContent, { opacity: content, transform: [{ translateY: rise }] }]}>
        <Text style={styles.splashTagline}>임대주택 예비순번, 언제쯤일까?</Text>
        <Text style={styles.splashTitle}>내 차례</Text>
        <Image style={styles.splashHouse} source={require('@/assets/images/splash-house.png')} contentFit="contain" />
      </RNAnimated.View>
    </RNAnimated.View>
  );
}

const keyframe = new Keyframe({
  0: {
    transform: [{ scale: INITIAL_SCALE_FACTOR }],
  },
  100: {
    transform: [{ scale: 1 }],
    easing: Easing.elastic(0.7),
  },
});

const logoKeyframe = new Keyframe({
  0: {
    transform: [{ scale: 1.3 }],
    opacity: 0,
  },
  40: {
    transform: [{ scale: 1.3 }],
    opacity: 0,
    easing: Easing.elastic(0.7),
  },
  100: {
    opacity: 1,
    transform: [{ scale: 1 }],
    easing: Easing.elastic(0.7),
  },
});

const glowKeyframe = new Keyframe({
  0: {
    transform: [{ rotateZ: '0deg' }],
  },
  100: {
    transform: [{ rotateZ: '7200deg' }],
  },
});

export function AnimatedIcon() {
  return (
    <View style={styles.iconContainer}>
      <Animated.View entering={glowKeyframe.duration(60 * 1000 * 4)} style={styles.glow}>
        <Image style={styles.glow} source={require('@/assets/images/logo-glow.png')} />
      </Animated.View>

      <Animated.View entering={keyframe.duration(DURATION)} style={styles.background} />
      <Animated.View style={styles.imageContainer} entering={logoKeyframe.duration(DURATION)}>
        <Image style={styles.image} source={require('@/assets/images/expo-logo.png')} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  imageContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  glow: {
    width: 201,
    height: 201,
    position: 'absolute',
  },
  iconContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    width: 128,
    height: 128,
    zIndex: 100,
  },
  image: {
    width: 76,
    height: 71,
  },
  background: {
    borderRadius: 40,
    experimental_backgroundImage: `linear-gradient(180deg, #3C9FFE, #0274DF)`,
    width: 128,
    height: 128,
    position: 'absolute',
  },
  splashContent: {
    alignItems: 'center',
  },
  splashTagline: {
    color: '#5d7268',
    fontSize: 19,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  splashTitle: {
    color: '#327e67',
    fontSize: 54,
    fontWeight: '900',
    letterSpacing: -1.5,
    marginTop: 6,
  },
  splashHouse: {
    width: 118,
    height: 112,
    marginTop: 34,
  },
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#E1F2EA',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
});
