import { useLanguage } from '@/i18n/useLanguage';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { LocationShareDuration } from '@g88/shared';
import { spacing, useAppTheme, type ThemeColors } from '@/theme';

interface Props {
  visible: boolean;
  starting?: boolean;
  onClose: () => void;
  onShare: (duration: LocationShareDuration) => void;
}

const OPTIONS: Array<{ value: LocationShareDuration; label: string; hint: string }> = [
  { value: '15m', label: '15 minutes', hint: 'Ends automatically' },
  { value: '60m', label: '1 hour', hint: 'Ends automatically' },
  { value: 'until_off', label: 'Until I turn it off', hint: 'You stop sharing' },
];

export function LocationShareSheet({
  visible,
  starting = false,
  onClose,
  onShare,
}: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [duration, setDuration] = useState<LocationShareDuration>('15m');

  const handleShare = (): void => {
    if (starting) return;
    onShare(duration);
  };

  const bottomPad = Math.max(insets.bottom, spacing.md);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: bottomPad + 16 }]} onPress={() => {}}>
          <View style={styles.handle} />
          <Text style={styles.title}>{translate("Share live location")}</Text>
          <Text style={styles.subtitle}>
            {translate("They will see your exact location while sharing is on.")} </Text>

          <View style={styles.options}>
            {OPTIONS.map((opt) => {
              const selected = duration === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  style={[styles.option, selected && styles.optionSelected]}
                  onPress={() => setDuration(opt.value)}
                  activeOpacity={0.85}
                >
                  <View style={[styles.radio, selected && styles.radioOn]}>
                    {selected ? <View style={styles.radioDot} /> : null}
                  </View>
                  <View style={styles.optionText}>
                    <Text style={styles.optionLabel}>{translate(opt.label)}</Text>
                    <Text style={styles.optionHint}>{translate(opt.hint)}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose} disabled={starting}>
              <Text style={styles.cancelText}>{translate("Cancel")}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.shareBtn, starting && styles.shareBtnDisabled]}
              onPress={handleShare}
              disabled={starting}
            >
              {starting ? (
                <ActivityIndicator color={colors.onPrimary} size="small" />
              ) : (
                <Text style={styles.shareText}>{translate("Share")}</Text>
              )}
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.67)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 20,
      // paddingBottom set inline from safe-area insets
      gap: 14,
    },
    handle: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.borderStrong,
    },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
    subtitle: { color: colors.textMuted, fontSize: 13, lineHeight: 18, marginTop: -6 },
    options: { gap: 8 },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    optionSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
    radio: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: colors.textFaint,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioOn: { borderColor: colors.primary },
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: colors.primary,
    },
    optionText: { flex: 1 },
    optionLabel: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
    optionHint: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
    cancelBtn: {
      flex: 1,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: colors.surfaceAlt,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    cancelText: { color: colors.textSecondary, fontWeight: '600', fontSize: 15 },
    shareBtn: {
      flex: 1,
      paddingVertical: 14,
      borderRadius: 14,
      backgroundColor: colors.primary,
      alignItems: 'center',
    },
    shareBtnDisabled: { opacity: 0.5 },
    shareText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  });
}
