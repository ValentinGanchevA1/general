import { useLanguage } from '@/i18n/useLanguage';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { showContentReportPrompt } from '@/features/reports/reportPrompt';
import {
  BottomSheetModal,
  BottomSheetView,
} from '@gorhom/bottom-sheet';
import Video from 'react-native-video';

import type { StoryCard, StoryReactionKind } from '@g88/shared';

import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useAppTheme, type ThemeColors } from '@/theme';
import { useAppDispatch } from '@/hooks/redux';
import {
  ActionSheetList,
  useSheetChrome,
  useSheetBackdrop,
} from '@/components/sheets';
import { reactToStory, recordStoryView } from '../storiesSlice';
import { useStoryProgress } from './useStoryProgress';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

interface Props {
  stories: StoryCard[];
  initialIndex: number;
  visible: boolean;
  onClose: () => void;
}

/** Full-screen sequential story viewer — progress logic lives in useStoryProgress. */
export function StoryViewer({ stories, initialIndex, visible, onClose }: Props) {
  const { t: translate } = useLanguage();
  const dispatch = useAppDispatch();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [index, setIndex] = useState(initialIndex);
  const [held, setHeld] = useState(false);
  // Context fallback so unit tests (no SafeAreaProvider) do not throw.
  const insets = useContext(SafeAreaInsetsContext) ?? {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  };
  /** Stories start muted (tap 🔊 to enable audio). */
  const [muted, setMuted] = useState(true);
  const [chromeDimmed, setChromeDimmed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoBuffering, setVideoBuffering] = useState(false);
  /** Bump to remount <Video> after Retry. */
  const [videoEpoch, setVideoEpoch] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const chromeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optionsRef = useRef<BottomSheetModal>(null);
  const optionsSnap = useMemo(() => ['22%'], []);
  const renderBackdrop = useSheetBackdrop(0.45);
  const sheetChrome = useSheetChrome();

  const current = stories[index];
  const storyId = current?.id;
  const mediaType = current?.mediaType;

  const goNext = useCallback(() => {
    setIndex((i) => {
      if (i < stories.length - 1) return i + 1;
      void Promise.resolve().then(() => onClose());
      return i;
    });
  }, [stories.length, onClose]);

  const goPrev = useCallback(() => {
    setIndex((i) => (i > 0 ? i - 1 : i));
  }, []);

  const { progressAnim, onVideoLoad, onVideoProgress, onVideoEnd, onVideoError, hardStop } =
    useStoryProgress({
      visible,
      storyId,
      mediaType,
      mediaEpoch: videoEpoch,
      held,
      onComplete: goNext,
    });

  useEffect(() => {
    if (!visible) return;
    void Promise.resolve().then(() => {
      setIndex(initialIndex);
      setHeld(false);
      setChromeDimmed(false);
      setVideoReady(false);
      setVideoFailed(false);
    });
  }, [visible, initialIndex]);

  useEffect(() => {
    if (!visible || !storyId) return;
    void dispatch(recordStoryView(storyId));
    void Promise.resolve().then(() => {
      setHeld(false);
      setChromeDimmed(false);
      setVideoReady(mediaType !== 'video');
      setVideoFailed(false);
      setVideoBuffering(false);
      setVideoEpoch(0);
      setImageFailed(false);
    });
    if (chromeTimer.current) clearTimeout(chromeTimer.current);
    chromeTimer.current = setTimeout(() => setChromeDimmed(true), 1_200);
    return () => {
      if (chromeTimer.current) clearTimeout(chromeTimer.current);
    };
  }, [visible, storyId, index, dispatch, mediaType]);

  const scheduleChromeDim = () => {
    if (chromeTimer.current) clearTimeout(chromeTimer.current);
    chromeTimer.current = setTimeout(() => setChromeDimmed(true), 1_200);
  };

  const onHoldStart = () => {
    setHeld(true);
    setChromeDimmed(false);
  };

  const onHoldEnd = () => {
    setHeld(false);
    scheduleChromeDim();
  };

  const onTapNav = (dir: 'prev' | 'next') => {
    hardStop();
    if (dir === 'prev') goPrev();
    else goNext();
  };

  const openOptions = () => {
    setHeld(true);
    optionsRef.current?.present();
  };

  if (!current) return null;

  const onReact = (kind: StoryReactionKind) => {
    void dispatch(reactToStory({ storyId: current.id, kind }));
  };

  const handleVideoLoad = (data: Parameters<typeof onVideoLoad>[0]) => {
    setVideoFailed(false);
    setVideoReady(true);
    setVideoBuffering(false);
    onVideoLoad(data);
  };

  const handleVideoError = () => {
    setVideoFailed(true);
    setVideoReady(true);
    setVideoBuffering(false);
    onVideoError();
  };

  const handleVideoBuffer = (meta: { isBuffering: boolean }) => {
    if (videoFailed) return;
    setVideoBuffering(meta.isBuffering);
  };

  const onRetryVideo = () => {
    hardStop();
    setVideoFailed(false);
    setVideoReady(false);
    setVideoBuffering(false);
    setVideoEpoch((e) => e + 1);
  };

  const onSkipFailedVideo = () => {
    hardStop();
    goNext();
  };

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent>
      <View style={[styles.root, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <ProgressRow
          stories={stories}
          index={index}
          progressAnim={progressAnim}
          dimmed={chromeDimmed}
        />

        <View style={[styles.header, chromeDimmed && styles.chromeDim]}>
          <Text style={styles.author}>{current.authorDisplayName}</Text>
          <View style={styles.headerRight}>
            {mediaType === 'video' ? (
              <Pressable
                onPress={() => setMuted((m) => !m)}
                hitSlop={12}
                accessibilityLabel={muted ? translate("Unmute") : translate("Mute")}
              >
                <Text style={styles.mute}>{muted ? '🔇' : '🔊'}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={openOptions} hitSlop={12} accessibilityLabel={translate("Story options")}>
              <Text style={styles.more}>···</Text>
            </Pressable>
            <Pressable onPress={onClose} hitSlop={12}>
              <Text style={styles.close}>✕</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.mediaWrap}>
          <Pressable
            style={styles.tapLeft}
            onPress={() => onTapNav('prev')}
            onLongPress={onHoldStart}
            onPressOut={onHoldEnd}
            delayLongPress={150}
          />
          <Pressable
            style={styles.tapRight}
            onPress={() => onTapNav('next')}
            onLongPress={onHoldStart}
            onPressOut={onHoldEnd}
            delayLongPress={150}
          />
          {current.mediaType === 'image' ? (
            <>
              <Image
                source={{ uri: current.mediaUrl }}
                style={styles.media}
                resizeMode="cover"
                onLoad={() => setImageFailed(false)}
                onError={() => {
                  setImageFailed(true);
                  console.warn("[StoryViewer] image media load failed");
                }}
              />
              {imageFailed ? (
                <View style={[StyleSheet.absoluteFillObject, styles.videoFailed]}>
                  <Text style={styles.videoFailedTitle}>{translate("Image unavailable")}</Text>
                  <Text style={styles.videoFailedBody}>
                    {translate("This story media could not be loaded.")} </Text>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <Video
                key={`${current.id}:${videoEpoch}`}
                source={{ uri: current.mediaUrl }}
                style={styles.media}
                resizeMode="cover"
                controls={false}
                muted={muted}
                repeat={false}
                paused={!visible || held || videoFailed}
                playInBackground={false}
                playWhenInactive={false}
                ignoreSilentSwitch="ignore"
                onEnd={onVideoEnd}
                onLoad={handleVideoLoad}
                onProgress={onVideoProgress}
                onError={handleVideoError}
                onBuffer={handleVideoBuffer}
              />
              {(!videoReady || videoBuffering) && !videoFailed ? (
                <View style={styles.videoLoading} pointerEvents="none">
                  <ActivityIndicator color={colors.textPrimary} size="large" />
                </View>
              ) : null}
              {videoFailed ? (
                <View style={styles.videoFailed} pointerEvents="box-none">
                  <Text style={styles.videoFailedTitle}>{translate("Couldn't play this video")}</Text>
                  <Text style={styles.videoFailedBody}>
                    {translate("Check your connection, or skip to the next story.")} </Text>
                  <View style={styles.videoFailedActions}>
                    <Pressable
                      style={styles.videoFailedBtn}
                      onPress={onRetryVideo}
                      accessibilityRole="button"
                      accessibilityLabel={translate("Retry video")}
                    >
                      <Text style={styles.videoFailedBtnText}>{translate("Retry")}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.videoFailedBtn, styles.videoFailedBtnSecondary]}
                      onPress={onSkipFailedVideo}
                      accessibilityRole="button"
                      accessibilityLabel={translate("Skip story")}
                    >
                      <Text style={styles.videoFailedBtnSecondaryText}>{translate("Skip")}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </>
          )}
        </View>

        {current.caption ? (
          <Text style={[styles.caption, chromeDimmed && styles.chromeDim]} numberOfLines={3}>
            {current.caption}
          </Text>
        ) : null}

        <View style={[styles.reactions, chromeDimmed && styles.chromeDim]}>
          <Pressable
            style={[styles.reactBtn, current.myReaction === 'heart' && styles.reactActive]}
            onPress={() => onReact('heart')}
          >
            <Text style={styles.reactEmoji}>💛</Text>
          </Pressable>
          <Pressable
            style={[styles.reactBtn, current.myReaction === 'wave' && styles.reactActive]}
            onPress={() => onReact('wave')}
          >
            <Text style={styles.reactEmoji}>👋</Text>
          </Pressable>
          <Text style={styles.counts}>
            {current.viewCount} {translate("views ·")} {current.reactionCount} {translate("reacts")} </Text>
        </View>

        <BottomSheetModal
          ref={optionsRef}
          snapPoints={optionsSnap}
          enablePanDownToClose
          enableDynamicSizing={false}
          backdropComponent={renderBackdrop}
          backgroundStyle={sheetChrome.background}
          handleIndicatorStyle={sheetChrome.handle}
          onDismiss={() => {
            setHeld(false);
            scheduleChromeDim();
          }}
        >
          <BottomSheetView style={sheetChrome.content}>
            <ActionSheetList
              title={translate("Story")}
              items={[
                {
                  key: 'report',
                  label: 'Report story',
                  icon: 'flag-outline',
                  destructive: true,
                  onPress: () => {
                    optionsRef.current?.dismiss();
                    showContentReportPrompt(dispatch, 'story', current.id);
                  },
                },
              ]}
            />
          </BottomSheetView>
        </BottomSheetModal>
      </View>
    </Modal>
  );
}

function ProgressRow({
  stories,
  index,
  progressAnim,
  dimmed,
}: {
  stories: StoryCard[];
  index: number;
  progressAnim: Animated.Value;
  dimmed: boolean;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={[styles.progressRow, dimmed && styles.chromeDim]}>
      {stories.map((s, i) => (
        <View key={s.id} style={styles.progressTrack}>
          {i < index ? (
            <View style={[styles.progressFill, styles.progressDone]} />
          ) : i === index ? (
            <Animated.View
              style={[
                styles.progressFill,
                {
                  width: progressAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: ['0%', '100%'],
                  }),
                },
              ]}
            />
          ) : (
            <View style={styles.progressFill} />
          )}
        </View>
      ))}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    progressRow: { flexDirection: 'row', gap: 4, paddingHorizontal: 12 },
    progressTrack: {
      flex: 1,
      height: 2,
      backgroundColor: colors.borderStrong,
      borderRadius: 1,
      overflow: 'hidden',
    },
    progressFill: { height: 2, width: 0, backgroundColor: colors.textPrimary },
    progressDone: { width: '100%' },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    author: { color: colors.textPrimary, fontWeight: '600', fontSize: 15 },
    mute: { fontSize: 18 },
    more: { color: colors.textPrimary, fontSize: 18, letterSpacing: 1 },
    close: { color: colors.textPrimary, fontSize: 18 },
    chromeDim: { opacity: 0.35 },
    mediaWrap: { flex: 1, justifyContent: 'center' },
    media: { width: SCREEN_W, height: SCREEN_H * 0.65 },
    videoLoading: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: colors.bg,
    },
    videoFailed: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: colors.surfaceRaised,
      paddingHorizontal: 24,
    },
    videoFailedTitle: {
      color: colors.textPrimary,
      fontSize: 16,
      fontWeight: '700',
      textAlign: 'center',
    },
    videoFailedBody: {
      color: colors.textSecondary,
      fontSize: 13,
      marginTop: 8,
      textAlign: 'center',
    },
    videoFailedActions: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 20,
    },
    videoFailedBtn: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.primary,
    },
    videoFailedBtnSecondary: {
      backgroundColor: colors.actionSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.actionBorder,
    },
    videoFailedBtnText: {
      color: colors.onPrimary,
      fontSize: 14,
      fontWeight: '700',
    },
    videoFailedBtnSecondaryText: {
      color: colors.textPrimary,
      fontSize: 14,
      fontWeight: '700',
    },
    tapLeft: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      width: '30%',
      zIndex: 2,
    },
    tapRight: {
      position: 'absolute',
      right: 0,
      top: 0,
      bottom: 0,
      width: '70%',
      zIndex: 2,
    },
    caption: {
      color: colors.textPrimary,
      paddingHorizontal: 16,
      paddingVertical: 8,
      fontSize: 14,
    },
    reactions: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 36,
      gap: 12,
    },
    reactBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.actionSoft,
      justifyContent: 'center',
      alignItems: 'center',
    },
    reactActive: { backgroundColor: colors.primarySoft },
    reactEmoji: { fontSize: 22 },
    counts: { color: colors.textSecondary, fontSize: 12, marginLeft: 8 },
  });
}
