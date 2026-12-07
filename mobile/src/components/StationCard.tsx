import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AppTheme } from '../theme/colors';
import type { Station } from '../types/station';
import {
  formatConfidence,
  formatDistance,
  formatDriveTime,
  formatFuelLabel,
  formatRating,
  getStatusMeta,
} from '../utils/stationFilters';

interface StationCardProps {
  station: Station;
  theme: AppTheme;
}

export const StationCard: React.FC<StationCardProps> = ({
  station,
  theme,
}) => {
  const statusMeta = getStatusMeta(station.status);
  const confidenceText = formatConfidence(station.confidence);
  const distanceText = formatDistance(station.distanceMeters);
  const driveTimeText = formatDriveTime(station.driveTimeMinutes, station.routeDistanceMeters);
  const addressText = station.address?.trim()
    ? `📍 ${station.address.trim()}`
    : '📍 Адрес не указан';
  const hasRating = station.rating != null;
  const formattedRating = hasRating
    ? formatRating(station.rating, station.ratingCount)
    : '';
  const showRatingBadge = hasRating && formattedRating.startsWith('★');

  const handleOpenYandexMaps = () => {
    if (station.yandexMapsUrl) {
      Linking.openURL(station.yandexMapsUrl).catch(() => {});
    }
  };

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
          {station.brand && (
            <Text style={[styles.subtitle, { color: theme.textSecondary }]} numberOfLines={1}>
              {station.brand}
            </Text>
          )}
          <Text style={[styles.subtitle, { color: theme.textSecondary }]} numberOfLines={2}>
            {addressText}
          </Text>
        </View>
        <View style={[styles.distancePill, { backgroundColor: theme.surfaceSecondary }]}>
          <Text style={[styles.distanceText, { color: theme.text }]}>{distanceText}</Text>
        </View>
      </View>

      {driveTimeText && (
        <View style={styles.driveTimeRow}>
          <View style={[styles.driveTimeBadge, { backgroundColor: theme.surfaceSecondary }]}>
            <Text style={[styles.driveTimeBadgeText, { color: theme.text }]}>
              {driveTimeText}
            </Text>
          </View>
          {station.trafficNote && (
            <Text style={[styles.trafficNoteText, { color: theme.textSecondary }]} numberOfLines={1}>
              {station.trafficNote}
            </Text>
          )}
        </View>
      )}

      <View style={styles.statusRow}>
        <View style={styles.badgesGroup}>
          <View style={[styles.statusBadge, { backgroundColor: statusMeta.bgColor }]}>
            <View style={[styles.statusDot, { backgroundColor: statusMeta.color }]} />
            <Text style={[styles.statusLabel, { color: statusMeta.textColor }]}>
              {statusMeta.label}
            </Text>
          </View>
          {showRatingBadge ? (
            <View
              style={[
                styles.ratingBadge,
                { backgroundColor: '#FEF3C7' },
              ]}
            >
              <Text style={[styles.ratingBadgeText, { color: '#92400E' }]}>
                {formattedRating}
              </Text>
            </View>
          ) : station.yandexMapsUrl ? (
            <Pressable
              onPress={handleOpenYandexMaps}
              style={({ pressed }) => [
                styles.ratingBadge,
                {
                  backgroundColor: theme.surfaceSecondary,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <Text style={[styles.ratingBadgeText, { color: theme.primary }]}>
                Яндекс Карты ↗
              </Text>
            </Pressable>
          ) : (
            <View
              style={[
                styles.ratingBadge,
                { backgroundColor: theme.surfaceSecondary },
              ]}
            >
              <Text style={[styles.ratingBadgeText, { color: theme.textSecondary }]}>
                Яндекс Карты ↗
              </Text>
            </View>
          )}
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

      {station.openingHours && (
        <View style={styles.footerRow}>
          <Text style={[styles.hoursText, { color: theme.textSecondary }]} numberOfLines={1}>
            Режим: {station.openingHours}
          </Text>
        </View>
      )}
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
  driveTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  driveTimeBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  driveTimeBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  trafficNoteText: {
    flex: 1,
    fontSize: 12,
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
});
