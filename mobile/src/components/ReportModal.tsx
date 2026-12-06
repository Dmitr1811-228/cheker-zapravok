import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { AppTheme } from '../theme/colors';
import type { ReportPayload, ReportStatus, Station } from '../types/station';

interface ReportModalProps {
  visible: boolean;
  station: Station | null;
  theme: AppTheme;
  onClose: () => void;
  onSubmit: (stationId: string, payload: ReportPayload) => Promise<void>;
}

const REPORT_OPTIONS: Array<{ value: ReportStatus; label: string; accent: string }> = [
  { value: 'WORKING', label: 'Работает', accent: '#16A34A' },
  { value: 'CLOSED', label: 'Закрыта', accent: '#DC2626' },
  { value: 'NO_FUEL', label: 'Нет топлива', accent: '#D97706' },
  { value: 'QUEUE', label: 'Очередь', accent: '#2563EB' },
];

const FUEL_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '92', label: '92' },
  { value: '95', label: '95' },
  { value: 'diesel', label: 'Дизель' },
  { value: 'lpg', label: 'Газ (LPG)' },
];

const RATING_OPTIONS = [1, 2, 3, 4, 5] as const;

export const ReportModal: React.FC<ReportModalProps> = ({
  visible,
  station,
  theme,
  onClose,
  onSubmit,
}) => {
  const [selectedStatus, setSelectedStatus] = useState<ReportStatus>('WORKING');
  const [selectedFuel, setSelectedFuel] = useState<string | undefined>(undefined);
  const [selectedRating, setSelectedRating] = useState<number | undefined>(undefined);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setSelectedStatus('WORKING');
      setSelectedFuel(undefined);
      setSelectedRating(undefined);
      setComment('');
      setError(null);
      setSubmitting(false);
    }
  }, [visible, station?.id]);

  if (!station) {
    return null;
  }

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const trimmedComment = comment.trim();
      await onSubmit(station.id, {
        status: selectedStatus,
        ...(selectedFuel ? { fuelType: selectedFuel } : {}),
        ...(typeof selectedRating === 'number' ? { rating: selectedRating } : {}),
        ...(trimmedComment ? { comment: trimmedComment } : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить отчёт');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>Сообщить статус АЗС</Text>
          <Text style={[styles.stationName, { color: theme.textSecondary }]} numberOfLines={1}>
            {station.name}
          </Text>

          <Text style={[styles.sectionLabel, { color: theme.text }]}>Текущая ситуация</Text>
          <View style={styles.optionsGrid}>
            {REPORT_OPTIONS.map((option) => {
              const active = selectedStatus === option.value;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setSelectedStatus(option.value)}
                  style={[
                    styles.optionButton,
                    {
                      backgroundColor: active ? option.accent : theme.surfaceSecondary,
                      borderColor: active ? option.accent : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.optionText,
                      { color: active ? '#FFFFFF' : theme.text },
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, { color: theme.text }]}>
            Топливо (необязательно)
          </Text>
          <View style={styles.fuelRow}>
            {FUEL_OPTIONS.map((fuel) => {
              const active = selectedFuel === fuel.value;
              return (
                <Pressable
                  key={fuel.value}
                  onPress={() =>
                    setSelectedFuel(active ? undefined : fuel.value)
                  }
                  style={[
                    styles.fuelChip,
                    {
                      backgroundColor: active ? theme.chipActiveBg : theme.surfaceSecondary,
                      borderColor: active ? theme.chipActiveBg : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.fuelChipText,
                      { color: active ? theme.chipActiveText : theme.text },
                    ]}
                  >
                    {fuel.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, { color: theme.text }]}>
            Оценка АЗС (1–5)
          </Text>
          <View style={styles.ratingRow}>
            {RATING_OPTIONS.map((star) => {
              const filled = selectedRating !== undefined && star <= selectedRating;
              const isSelected = selectedRating === star;
              return (
                <Pressable
                  key={star}
                  onPress={() => setSelectedRating(isSelected ? undefined : star)}
                  style={[
                    styles.starButton,
                    {
                      backgroundColor: filled ? '#FEF3C7' : theme.surfaceSecondary,
                      borderColor: filled ? '#F59E0B' : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.starText,
                      { color: filled ? '#D97706' : theme.textSecondary },
                    ]}
                  >
                    ★ {star}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, { color: theme.text }]}>
            Комментарий (необязательно)
          </Text>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder="Например: работает 2 колонки, очередь 5 мин"
            placeholderTextColor={theme.textSecondary}
            multiline
            maxLength={240}
            style={[
              styles.input,
              {
                color: theme.text,
                backgroundColor: theme.surfaceSecondary,
                borderColor: theme.border,
              },
            ]}
          />

          {error && (
            <View style={[styles.errorBox, { backgroundColor: theme.dangerBg }]}>
              <Text style={[styles.errorText, { color: theme.dangerText }]}>{error}</Text>
            </View>
          )}

          <View style={styles.actionsRow}>
            <Pressable
              onPress={onClose}
              disabled={submitting}
              style={[styles.secondaryBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Отмена</Text>
            </Pressable>
            <Pressable
              onPress={handleConfirm}
              disabled={submitting}
              style={[
                styles.primaryBtn,
                { backgroundColor: theme.primary, opacity: submitting ? 0.7 : 1 },
              ]}
            >
              {submitting ? (
                <ActivityIndicator color={theme.primaryText} size="small" />
              ) : (
                <Text style={[styles.primaryBtnText, { color: theme.primaryText }]}>
                  Отправить
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
  },
  stationName: {
    fontSize: 14,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  optionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  optionButton: {
    width: '48%',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
  optionText: {
    fontSize: 14,
    fontWeight: '700',
  },
  fuelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  fuelChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  fuelChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  ratingRow: {
    flexDirection: 'row',
    gap: 8,
  },
  starButton: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
    alignItems: 'center',
  },
  starText: {
    fontSize: 13,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 72,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  errorBox: {
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
