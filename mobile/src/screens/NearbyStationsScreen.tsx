import * as Location from 'expo-location';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from 'react-native';
import { LogsModal } from '../components/LogsModal';
import { ReportModal } from '../components/ReportModal';
import { StationCard } from '../components/StationCard';
import { API_BASE_URL, fetchNearbyStations, submitStationReport } from '../services/api';
import { getTheme } from '../theme/colors';
import type { CityPreset, ReportPayload, Station } from '../types/station';
import { logger } from '../utils/logger';
import {
  filterStations,
  type FuelFilterValue,
  sortStationsByDistance,
} from '../utils/stationFilters';

const CITY_PRESETS: CityPreset[] = [
  { id: 'samara', label: 'Самара', lat: 53.1959, lon: 50.1002 },
  { id: 'tolyatti', label: 'Тольятти', lat: 53.5078, lon: 49.4204 },
  { id: 'syzran', label: 'Сызрань', lat: 53.1557, lon: 48.4681 },
  { id: 'novokuybyshevsk', label: 'Новокуйбышевск', lat: 53.0996, lon: 49.9477 },
  { id: 'zhigulevsk', label: 'Жигулёвск', lat: 53.3978, lon: 49.4962 },
  { id: 'kinel', label: 'Кинель', lat: 53.2253, lon: 50.6211 },
];

const FUEL_CHIPS: Array<{ value: FuelFilterValue; label: string }> = [
  { value: 'ALL', label: 'Все' },
  { value: '92', label: '92' },
  { value: '95', label: '95' },
  { value: 'DIESEL', label: 'Дизель' },
  { value: 'LPG', label: 'Газ (LPG)' },
];

export const NearbyStationsScreen: React.FC = () => {
  const colorScheme = useColorScheme();
  const theme = useMemo(() => getTheme(colorScheme === 'dark'), [colorScheme]);

  const [coords, setCoords] = useState<{ lat: number; lon: number; label: string }>({
    lat: CITY_PRESETS[0].lat,
    lon: CITY_PRESETS[0].lon,
    label: `${CITY_PRESETS[0].label} (по умолчанию)`,
  });
  const [stations, setStations] = useState<Station[]>([]);
  const [onlyWorking, setOnlyWorking] = useState(false);
  const [fuelType, setFuelType] = useState<FuelFilterValue>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedStation, setSelectedStation] = useState<Station | null>(null);
  const [logsVisible, setLogsVisible] = useState(false);

  const loadStations = useCallback(
    async (lat: number, lon: number, isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const response = await fetchNearbyStations({
          lat,
          lon,
          radius: 5000,
          onlyWorking,
          fuel: fuelType,
          baseUrl: API_BASE_URL,
        });
        setStations(response.stations ?? []);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Ошибка загрузки АЗС';
        setError(message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onlyWorking, fuelType],
  );

  const detectGpsLocation = useCallback(async () => {
    logger.info('GPS', 'Requesting foreground location permission');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        logger.warn('GPS', 'Location permission denied, using city preset');
        setError('Доступ к GPS отклонён — выберите город вручную ниже.');
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      const nextCoords = {
        lat: Number(position.coords.latitude.toFixed(5)),
        lon: Number(position.coords.longitude.toFixed(5)),
        label: 'GPS',
      };
      logger.info('GPS', 'Location detected', nextCoords);
      setCoords(nextCoords);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка GPS';
      logger.warn('GPS', 'Failed to get GPS position, fallback to preset', { message });
    }
  }, []);

  useEffect(() => {
    detectGpsLocation();
  }, [detectGpsLocation]);

  useEffect(() => {
    loadStations(coords.lat, coords.lon);
  }, [coords.lat, coords.lon, loadStations]);

  const handleSelectCity = (city: CityPreset) => {
    logger.info('Location', 'City preset selected', { city: city.label });
    setError(null);
    setCoords({ lat: city.lat, lon: city.lon, label: city.label });
  };

  const handleSubmitReport = async (stationId: string, payload: ReportPayload) => {
    const result = await submitStationReport(stationId, {
      ...payload,
      lat: coords.lat,
      lon: coords.lon,
    });

    if (
      result.updatedStatus ||
      result.updatedRating !== undefined ||
      result.updatedRatingCount !== undefined
    ) {
      setStations((prev) =>
        prev.map((item) =>
          item.id === stationId
            ? {
                ...item,
                status: result.updatedStatus ?? item.status,
                confidence: result.confidence ?? item.confidence,
                rating: result.updatedRating !== undefined ? result.updatedRating : item.rating,
                ratingCount: result.updatedRatingCount ?? item.ratingCount,
              }
            : item,
        ),
      );
    }
    await loadStations(coords.lat, coords.lon, true);
  };

  const visibleStations = useMemo(() => {
    const filtered = filterStations(stations, {
      onlyWorking,
      fuelType,
      query: searchQuery,
    });
    return sortStationsByDistance(filtered);
  }, [stations, onlyWorking, fuelType, searchQuery]);

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.topBar}>
        <View>
          <Text style={[styles.appTitle, { color: theme.text }]}>Чекер заправок</Text>
          <Text style={[styles.coordsText, { color: theme.textSecondary }]}>
            Самарская область
          </Text>
        </View>
        <View style={styles.topActions}>
          <Pressable
            onPress={detectGpsLocation}
            style={[styles.topBtn, { backgroundColor: theme.surfaceSecondary }]}
          >
            <Text style={[styles.topBtnText, { color: theme.text }]}>GPS</Text>
          </Pressable>
          <Pressable
            onPress={() => setLogsVisible(true)}
            style={[styles.topBtn, { backgroundColor: theme.surfaceSecondary }]}
          >
            <Text style={[styles.topBtnText, { color: theme.text }]}>Логи</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.cityRow}
        style={styles.cityScroll}
      >
        {CITY_PRESETS.map((city) => {
          const isCurrent =
            Math.abs(coords.lat - city.lat) < 0.001 &&
            Math.abs(coords.lon - city.lon) < 0.001;
          return (
            <Pressable
              key={city.id}
              onPress={() => handleSelectCity(city)}
              style={[
                styles.cityChip,
                {
                  backgroundColor: isCurrent ? theme.chipActiveBg : theme.chipBg,
                  borderColor: isCurrent ? theme.chipActiveBg : theme.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.cityChipText,
                  { color: isCurrent ? theme.chipActiveText : theme.chipText },
                ]}
              >
                {city.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.controlsBox}>
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Поиск по названию, бренду или адресу"
          placeholderTextColor={theme.textSecondary}
          style={[
            styles.searchInput,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
        />

        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: theme.text }]}>Только рабочие</Text>
          <Switch
            value={onlyWorking}
            onValueChange={setOnlyWorking}
            trackColor={{ false: theme.border, true: theme.primary }}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.fuelRow}
        >
          {FUEL_CHIPS.map((chip) => {
            const active = fuelType === chip.value;
            return (
              <Pressable
                key={chip.value}
                onPress={() => setFuelType(chip.value)}
                style={[
                  styles.fuelChip,
                  {
                    backgroundColor: active ? theme.chipActiveBg : theme.chipBg,
                    borderColor: active ? theme.chipActiveBg : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.fuelChipText,
                    { color: active ? theme.chipActiveText : theme.chipText },
                  ]}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {error && (
        <View style={[styles.errorBanner, { backgroundColor: theme.dangerBg }]}>
          <Text style={[styles.errorText, { color: theme.dangerText }]}>{error}</Text>
          <Pressable onPress={() => loadStations(coords.lat, coords.lon)}>
            <Text style={[styles.retryText, { color: theme.dangerText }]}>Повторить</Text>
          </Pressable>
        </View>
      )}

      {loading && stations.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
            Ищем ближайшие АЗС...
          </Text>
        </View>
      ) : (
        <FlatList
          data={visibleStations}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadStations(coords.lat, coords.lon, true)}
              tintColor={theme.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                АЗС не найдены
              </Text>
              <Text style={[styles.emptySubtitle, { color: theme.textSecondary }]}>
                Попробуйте отключить фильтр «Только рабочие» или выбрать другой вид топлива.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <StationCard
              station={item}
              theme={theme}
              onReportPress={setSelectedStation}
            />
          )}
        />
      )}

      <ReportModal
        visible={selectedStation !== null}
        station={selectedStation}
        theme={theme}
        onClose={() => setSelectedStation(null)}
        onSubmit={handleSubmitReport}
      />

      <LogsModal
        visible={logsVisible}
        theme={theme}
        onClose={() => setLogsVisible(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  appTitle: {
    fontSize: 22,
    fontWeight: '800',
  },
  coordsText: {
    fontSize: 12,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    gap: 8,
  },
  topBtn: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  topBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  cityScroll: {
    maxHeight: 42,
  },
  cityRow: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  cityChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  cityChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  controlsBox: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 10,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  fuelRow: {
    gap: 8,
  },
  fuelChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  fuelChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  errorBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  retryText: {
    fontSize: 13,
    fontWeight: '800',
    textDecorationLine: 'underline',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 24,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 10,
  },
  loadingText: {
    fontSize: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  emptySubtitle: {
    fontSize: 14,
    textAlign: 'center',
  },
});
