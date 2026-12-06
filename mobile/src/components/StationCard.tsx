import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AppTheme } from '../theme/colors';
import type { Station } from '../types/station';
import {
  formatConfidence,
  formatDistance,
  formatFuelLabel,
  formatRating,
  getStatusMeta,
} from '../utils/stationFilters';

interface StationCardProps {
  station: Station;
  theme: AppTheme;
  onReportPress: (station: Station) => void;
}

export const StationCard: React.FC<StationCardProps> = ({
  station,
  theme,
  onReportPress,
}) => {
  const statusMeta = getStatusMeta(station.status);
  const confidenceText = formatConfidence(station.confidence);
  const distanceText = formatDistance(station.distanceMeters);
  const formattedRating = formatRating(station.rating, station.ratingCount);
  const hasRating = formattedRating.startsWith('★');
  const ratingBadgeText = hasRating ? formattedRating : `★ ${formattedRating}`;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={[styles.name, { color: theme.text }]} numberOfLines={2}>
            {station.name}
          </Text>
          {(station.brand || station.address) && (
            <Text style={[styles.subtitle, { color: theme.textSecondary }]} numberOfLines={2}>
              {[station.brand, station.address].filter(Boolean).join(' • ')}
            </Text>
          )}
        </View>
        <View style={[styles.distancePill, { backgroundColor: theme.surfaceSecondary }]}>
          <Text style={[styles.distanceText, { color: theme.text }]}>{distanceText}</Text>
        </View>
      </View>

      <View style={styles.statusRow}>
        <View style={styles.badgesGroup}>
          <View style={[styles.statusBadge, { backgroundColor: statusMeta.bgColor }]}>
            <View style={[styles.statusDot, { backgroundColor: statusMeta.color }]} />
            <Text style={[styles.statusLabel, { color: statusMeta.textColor }]}>
              {statusMeta.label}
            </Text>
          </View>
          <View
            style={[
              styles.ratingBadge,
              {
                backgroundColor: hasRating ? '#FEF3C7' : theme.surfaceSecondary,
              },
            ]}
          >
            <Text
              style={[
                styles.ratingBadgeText,
                { color: hasRating ? '#92400E' : theme.textSecondary },
              ]}
            >
              {ratingBadgeText}
            </Text>
          </View>
        </View>
        <Text style={[styles.confidenceText, { color: theme.textSecondary }]}>
          Уверенность: {confidenceText}
        </Text>
      </View>

      {station.reasons.length > 0 && (
        <View style={styles.reasonsContainer}>
          {station.reasons.map((reason, idx) => (
            <View
              key={`${station.id}-reason-${idx}`}
              style={[styles.reasonChip, { backgroundColor: theme.surfaceSecondary }]}
            >
              <Text style={[styles.reasonText, { color: theme.textSecondary }]}>
                {reason}
              </Text>
            </View>
          ))}
        </View>
      )}

      {station.fuels.length > 0 && (
        <View style={styles.fuelsRow}>
          {station.fuels.map((fuel) => (
            <View
              key={`${station.id}-fuel-${fuel}`}
              style={[styles.fuelTag, { borderColor: theme.border }]}
            >
              <Text style={[styles.fuelText, { color: theme.text }]}>
                {formatFuelLabel(fuel)}
              </Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.footerRow}>
        {station.openingHours ? (
          <Text style={[styles.hoursText, { color: theme.textSecondary }]} numberOfLines={1}>
            Режим: {station.openingHours}
          </Text>
        ) : (
          <View />
        )}
        <Pressable
          onPress={() => onReportPress(station)}
          style={({ pressed }) => [
            styles.reportButton,
            {
              backgroundColor: theme.primary,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Text style={[styles.reportButtonText, { color: theme.primaryText }]}>
            Сообщить статус
          </Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  name: {
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
  },
  distancePill: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  distanceText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  badgesGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 6,
  },
  ratingBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  ratingBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  confidenceText: {
    fontSize: 12,
    fontWeight: '600',
  },
  reasonsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reasonChip: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  reasonText: {
    fontSize: 12,
  },
  fuelsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  fuelTag: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  fuelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    gap: 8,
  },
  hoursText: {
    flex: 1,
    fontSize: 12,
  },
  reportButton: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  reportButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
