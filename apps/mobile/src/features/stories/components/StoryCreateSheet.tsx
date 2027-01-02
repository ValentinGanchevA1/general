import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Video from 'react-native-video';

import { STORY_LIMITS } from '@g88/shared';

import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { useAppTheme, type ThemeColors } from '@/theme';
import { extractMessage } from '@/utils/extractMessage';
import { createStory, presignStory } from '../storiesSlice';

interface PendingMedia {
  mediaUrl: string;
  mediaType: 'image' | 'video';
}

interface Props {
  visible: boolean;
  onClose: () => void;
  location: { lat: number; lng: number } | null;
  /** Pick media first, then call getPresign(contentType) for the real type. */
  pickAndUpload: (
    getPresign: (contentType: string) => Promise<{
      uploadUrl: string;
      publicUrl: string;
    }>,
  ) => Promise<{ mediaUrl: string; mediaType: 'image' | 'video' } | null>;
}

/** Create sheet: pick → preview → caption → post (keeps media on post failure). */
export function StoryCreateSheet({
  visible,
  onClose,
  location,
  pickAndUpload,
}: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const dispatch = useAppDispatch();
  const posting = useAppSelector((s) => s.stories.posting);
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMedia | null>(null);
  const [picking, setPicking] = useState(false);

  const resetForm = (): void => {
    setError(null);
    setPicking(false);
    setCaption('');
    setPending(null);
  };

  const handleClose = (): void => {
    resetForm();
    onClose();
  };

  const onPick = async (): Promise<void> => {
    setError(null);
    setPicking(true);
    try {
      const uploaded = await pickAndUpload(async (contentType) => {
        return dispatch(presignStory({ contentType })).unwrap();
      });
      if (!uploaded) {
        // User cancelled picker — not an error
        return;
      }
      setPending(uploaded);
    } catch (e) {
      setError(humanizeError(e, 'Could not upload media. Try a shorter clip or another photo.'));
    } finally {
      setPicking(false);
    }
  };

  const onPost = async (): Promise<void> => {
    setError(null);
    if (!location) {
      setError('Location unavailable — enable location and try again.');
      return;
    }
    if (!pending) {
      setError('Pick a photo or video first.');
      return;
    }
    try {
      const trimmed = caption.trim();
      await dispatch(
        createStory({
          mediaUrl: pending.mediaUrl,
          mediaType: pending.mediaType,
          location,
          ...(trimmed ? { caption: trimmed } : {}),
        }),
      ).unwrap();
      resetForm();
      onClose();
    } catch (e) {
      // Keep caption + pending so user can retry without re-picking.
      setError(humanizeError(e, 'Could not post. Check connection and try again.'));
    }
  };

  const onChangeMedia = (): void => {
    setPending(null);
    setError(null);
    void onPick();
  };

  const busy = posting || picking;
  const disabledState = { disabled: busy } as const;

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>{translate("New story")}</Text>
          <Text style={styles.hint}>
            {translate("Photo or video (max")} {STORY_LIMITS.videoMaxSeconds}{translate("s) · nearby · 24h")} </Text>

          {pending ? (
            <View style={styles.previewWrap}>
              {pending.mediaType === 'image' ? (
                <Image
                  source={{ uri: pending.mediaUrl }}
                  style={styles.preview}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.preview}>
                  <Video
                    source={{ uri: pending.mediaUrl }}
                    style={StyleSheet.absoluteFill}
                    resizeMode="cover"
                    muted
                    repeat
                    paused={false}
                    controls={false}
                    playInBackground={false}
                    playWhenInactive={false}
                  />
                  <View style={styles.previewVideoBadge} pointerEvents="none">
                    <Text style={styles.previewVideoLabel}>{translate("Video · max")} {STORY_LIMITS.videoMaxSeconds}s</Text>
                  </View>
                </View>
              )}
              <Pressable
                onPress={onChangeMedia}
                style={styles.changeMedia}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={translate("Change story media")}
                accessibilityState={disabledState}
              >
                <Text style={styles.changeMediaText}>{translate("Change media")}</Text>
              </Pressable>
            </View>
          ) : null}

          <TextInput
            style={styles.caption}
            placeholder={translate("Add a caption (optional)")}
            placeholderTextColor={colors.textMuted}
            value={caption}
            onChangeText={setCaption}
            maxLength={STORY_LIMITS.captionMax}
            multiline
            editable={!busy}
          />

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.row}>
            <Pressable
              onPress={handleClose}
              style={styles.cancelBtn}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={translate("Cancel story creation")}
              accessibilityState={disabledState}
            >
              <Text style={styles.cancelText}>{translate("Cancel")}</Text>
            </Pressable>

            {!pending ? (
              <Pressable
                onPress={() => void onPick()}
                style={[styles.postBtn, busy && styles.postBtnDisabled]}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={translate("Pick story media")}
                accessibilityState={disabledState}
              >
                {picking ? (
                  <ActivityIndicator color={colors.textPrimary} />
                ) : (
                  <Text style={styles.postText}>{translate("Pick media")}</Text>
                )}
              </Pressable>
            ) : (
              <Pressable
                onPress={() => void onPost()}
                style={[styles.postBtn, busy && styles.postBtnDisabled]}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={translate("Post story")}
                accessibilityState={disabledState}
              >
                {posting ? (
                  <ActivityIndicator color={colors.textPrimary} />
                ) : (
                  <Text style={styles.postText}>{translate("Post")}</Text>
                )}
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function humanizeError(e: unknown, fallback: string): string {
  const raw = extractMessage(e, fallback);
  if (raw === 'Rejected') return fallback;
  const lower = raw.toLowerCase();
  if (lower.includes('permission') || lower.includes('camera')) {
    return 'Camera or library permission needed. Allow access in Settings.';
  }
  if (lower.includes('too large') || lower.includes('shorter')) {
    return raw;
  }
  if (lower.includes('gate') || lower.includes('verify') || lower.includes('email')) {
    return raw;
  }
  // Product-authored messages are allowed, but cap copy so a malformed error
  // can never dump a large diagnostic string into the sheet.
  return raw.length > 120 ? fallback : raw;
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.surfaceRaised,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      padding: 20,
      paddingBottom: 32,
    },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '700', marginBottom: 4 },
    hint: { color: colors.textMuted, fontSize: 13, marginBottom: 12 },
    previewWrap: { marginBottom: 12 },
    preview: {
      width: '100%',
      height: 160,
      borderRadius: 12,
      backgroundColor: colors.surfaceAlt,
      overflow: 'hidden',
    },
    previewVideoBadge: {
      position: 'absolute',
      left: 10,
      bottom: 10,
      backgroundColor: 'rgba(0,0,0,0.55)',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
    },
    previewVideoLabel: { color: colors.textPrimary, fontSize: 12, fontWeight: '600' },
    changeMedia: {
      alignSelf: 'flex-start',
      marginTop: 8,
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 8,
    },
    changeMediaText: { color: colors.primary, fontSize: 13, fontWeight: '600' },
    caption: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: 12,
      color: colors.textPrimary,
      padding: 12,
      minHeight: 72,
      textAlignVertical: 'top',
      marginBottom: 12,
    },
    error: { color: colors.danger, marginBottom: 8, fontSize: 13 },
    row: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12 },
    cancelBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    cancelText: { color: colors.textSecondary, fontSize: 15 },
    postBtn: {
      backgroundColor: colors.accent,
      borderRadius: 12,
      minHeight: 44,
      paddingHorizontal: 20,
      minWidth: 120,
      alignItems: 'center',
      justifyContent: 'center',
    },
    postBtnDisabled: { opacity: 0.6 },
    postText: { color: colors.textPrimary, fontWeight: '700', fontSize: 15 },
  });
}
