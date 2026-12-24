import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform, Share } from 'react-native';

const REVIEW_ASKED_KEY = 'housing-tracker.review-asked';
const IOS_REVIEW_URL = 'https://apps.apple.com/app/id6824419011?action=write-review';
const ANDROID_REVIEW_URL = 'market://details?id=kr.co.uulab.housingtracker&showAllReviews=true';
const ANDROID_REVIEW_WEB_URL = 'https://play.google.com/store/apps/details?id=kr.co.uulab.housingtracker&showAllReviews=true';
// 소개 페이지가 from 값을 스토어 링크에 넘겨, 공유로 들어온 설치를 따로 셀 수 있게 한다.
const SHARE_URL = 'https://myturn.yyyerin.co.kr/?from=share';

/** 별점 요청은 한 번만 띄운다. 이미 물어봤으면 false. */
export async function shouldAskReview() {
  try {
    return !(await AsyncStorage.getItem(REVIEW_ASKED_KEY));
  } catch {
    return false;
  }
}

export async function markReviewAsked() {
  try {
    await AsyncStorage.setItem(REVIEW_ASKED_KEY, new Date().toISOString());
  } catch {
    // 저장에 실패하면 다음에 한 번 더 물어볼 수 있다. 앱 동작에는 영향이 없다.
  }
}

export async function openStoreReview() {
  await markReviewAsked();
  if (Platform.OS === 'ios') {
    await Linking.openURL(IOS_REVIEW_URL);
    return;
  }
  try {
    await Linking.openURL(ANDROID_REVIEW_URL);
  } catch {
    await Linking.openURL(ANDROID_REVIEW_WEB_URL);
  }
}

export async function shareApp() {
  try {
    await Share.share({
      message: `임대주택 예비순번, 언제쯤 내 차례가 올까요?\n순번을 기록하면 예상 시기를 알려주고, 대기인원이 바뀌면 알림을 보내주는 무료 앱 '내 차례'예요.\n${SHARE_URL}`,
    });
  } catch {
    // 사용자가 공유 창을 닫은 경우도 여기로 온다.
  }
}
