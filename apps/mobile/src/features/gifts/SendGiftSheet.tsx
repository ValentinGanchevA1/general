import { useLanguage } from '@/i18n/useLanguage';
// apps/mobile/src/features/gifts/SendGiftSheet.tsx
//
// Bottom-sheet (Modal) for sending a gift from a user's profile. Shows the
// caller's wallet balance, a catalog grid with unaffordable items disabled,
// an optional note, and a send button. Spends XP via POST /gifts/send.

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { appAlert } from '@/ui/appAlert';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import type { GiftCatalogItem } from '@g88/shared';
import { useAppTheme, type ThemeColors } from '@/theme';
import { extractMessage } from '@/utils/extractMessage';
import { sendGift, useGiftBalance, useGiftCatalog } from './useGifts';

interface Props {
  visible: boolean;
  recipientId: string;
  recipientName: string;
  onClose: () => void;
  /** Called with the new wallet balance after a successful send. */
  onSent?: (spendableXp: number) => void;
}

function readErrorCode(error: unknown): string | null {
  if (error === null || typeof error !== 'object' || !('code' in error)) return null;
  const code = (error as { code: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function SendGiftSheet({
  visible,
  recipientId,
  recipientName,
  onClose,
  onSent,
}: Props): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const xpGold = colors.premium;
  const { catalog } = useGiftCatalog();
  const { spendableXp, refresh } = useGiftBalance();
  const [selected, setSelected] = useState<GiftCatalogItem | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => { if (visible) refresh(); }, [visible, refresh]);

  const reset = (): void => { setSelected(null); setMessage(''); };
  const close = (): void => { reset(); onClose(); };

  const canAfford = (item: GiftCatalogItem): boolean => item.costXp <= spendableXp;

  const handleSend = async (): Promise<void> => {
    if (!selected || sending) return;
    setSending(true);
    try {
      const note = message.trim();
      const res = await sendGift({
        recipientId,
        giftId: selected.id,
        ...(note ? { message: note } : {}),
      });
      onSent?.(res.spendableXp);
      appAlert(`Gift sent ${selected.emoji}`, `You sent a ${selected.label} to ${recipientName}.`);
      close();
    } catch (error) {
      const code = readErrorCode(error);
      appAlert(
        code === 'gift.insufficient_xp'
          ? 'Not enough XP'
          : code === 'gift.blocked'
            ? 'Blocked'
            : 'Could not send gift',
        extractMessage(error, 'Try again in a moment.'),
      );
      if (code === 'gift.insufficient_xp') refresh();
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>{translate("Send a gift")}</Text>
            <View style={styles.balancePill}>
              <Icon name="star-four-points" size={13} color={xpGold} />
              <Text style={[styles.balanceText, { color: xpGold }]}>{spendableXp.toLocaleString()} XP</Text>
            </View>
          </View>
          <Text style={styles.subtitle}>{translate("To")} {recipientName}</Text>

          <View style={styles.grid}>
            {catalog.map((item) => {
              const affordable = canAfford(item);
              const isSelected = selected?.id === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.giftCell,
                    isSelected && styles.giftCellSelected,
                    !affordable && styles.giftCellDisabled,
                  ]}
                  disabled={!affordable || sending}
                  onPress={() => setSelected(item)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.giftEmoji}>{item.emoji}</Text>
                  <Text style={styles.giftLabel}>{translate(item.label)}</Text>
                  <Text
                    style={[
                      styles.giftCost,
                      { color: xpGold },
                      !affordable && styles.giftCostDisabled,
                    ]}
                  >
                    {item.costXp} XP
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TextInput
            style={styles.note}
            placeholder={translate("Add a note (optional)")}
            placeholderTextColor={colors.textFaint}
            value={message}
            onChangeText={setMessage}
            maxLength={120}
            editable={!sending}
          />

          <TouchableOpacity
            style={[styles.sendBtn, (!selected || sending) && styles.sendBtnDisabled]}
            disabled={!selected || sending}
            onPress={() => { void handleSend(); }}
            activeOpacity={0.85}
          >
            {sending ? (
              <ActivityIndicator color={colors.onPrimary} />
            ) : (
              <Text style={styles.sendBtnText}>
                {selected ? `Send ${selected.label} · ${selected.costXp} XP` : translate("Pick a gift")}
              </Text>
            )}
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingBottom: 32,
      paddingTop: 10,
    },
    handle: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.borderStrong,
      marginBottom: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
    balancePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
    },
    balanceText: { fontSize: 13, fontWeight: '700' },
    subtitle: { color: colors.textMuted, fontSize: 13, marginTop: 4, marginBottom: 16 },
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    giftCell: {
      width: '30%',
      flexGrow: 1,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      paddingVertical: 12,
      alignItems: 'center',
    },
    giftCellSelected: {
      borderColor: colors.primary,
    },
    giftCellDisabled: {
      opacity: 0.4,
    },
    giftEmoji: { fontSize: 28 },
    giftLabel: { color: colors.textPrimary, fontSize: 12, fontWeight: '600', marginTop: 4 },
    giftCost: { fontSize: 11, marginTop: 2 },
    giftCostDisabled: { color: colors.textFaint },
    note: {
      marginTop: 14,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      color: colors.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
    },
    sendBtn: {
      marginTop: 14,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: 'center',
    },
    sendBtnDisabled: {
      opacity: 0.45,
    },
    sendBtnText: {
      color: colors.onPrimary,
      fontSize: 15,
      fontWeight: '700',
    },
  });
}
