const { expo } = require('./app.json');

module.exports = ({ config }) => {
  const nativeAppKey = process.env.EXPO_PUBLIC_KAKAO_NATIVE_APP_KEY;
  const plugins = (config.plugins || []).filter((plugin) => plugin !== 'expo-secure-store' && plugin !== 'expo-build-properties');

  if (nativeAppKey) {
    plugins.push([
      '@react-native-kakao/core',
      {
        nativeAppKey,
        ios: { handleKakaoOpenUrl: true },
        android: { authCodeHandlerActivity: true },
      },
    ]);
    plugins.push([
      'expo-build-properties',
      {
        android: {
          extraMavenRepos: ['https://devrepo.kakao.com/nexus/content/groups/public/'],
          // Play가 요구하는 코드 최적화(R8). v9에서는 카카오 SDK의 Retrofit 호출이 깨져 로그인 중 앱이 종료됐다.
          // R8 full mode가 Retrofit 인터페이스의 제네릭 시그니처와 코루틴 Continuation을 지워서라, 카카오 SDK는 통째로 두고
          // Retrofit·Gson이 리플렉션으로 읽는 정보를 남긴다.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          extraProguardRules: [
            '-keep class com.kakao.sdk.** { *; }',
            '-keep interface com.kakao.sdk.** { *; }',
            '-keepattributes Signature, InnerClasses, EnclosingMethod, Exceptions',
            '-keepattributes RuntimeVisibleAnnotations, RuntimeVisibleParameterAnnotations, AnnotationDefault',
            '-keepclassmembers,allowshrinking,allowobfuscation interface * { @retrofit2.http.* <methods>; }',
            '-keep,allowobfuscation,allowshrinking interface retrofit2.Call',
            '-keep,allowobfuscation,allowshrinking class retrofit2.Response',
            '-keep,allowobfuscation,allowshrinking class kotlin.coroutines.Continuation',
            '-keep class com.google.gson.reflect.TypeToken { *; }',
            '-keep class * extends com.google.gson.reflect.TypeToken',
            '-keep class * extends com.google.gson.TypeAdapter',
            '-keep class * implements com.google.gson.TypeAdapterFactory',
            '-keep class * implements com.google.gson.JsonSerializer',
            '-keep class * implements com.google.gson.JsonDeserializer',
            '-dontwarn org.bouncycastle.jsse.**',
            '-dontwarn org.conscrypt.*',
            '-dontwarn org.openjsse.**',
          ].join('\n'),
        },
      },
    ]);
  }

  return { ...expo, ...config, plugins };
};
