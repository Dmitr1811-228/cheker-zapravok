import React, { useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { AppTheme } from '../theme/colors';
import { logger, type LogEntry, type LogLevel } from '../utils/logger';

interface LogsModalProps {
  visible: boolean;
  theme: AppTheme;
  onClose: () => void;
}

const LEVEL_COLORS: Record<LogLevel, string> = {
  debug: '#64748B',
  info: '#2563EB',
  warn: '#D97706',
  error: '#DC2626',
};

export const LogsModal: React.FC<LogsModalProps> = ({ visible, theme, onClose }) => {
  const [entries, setEntries] = useState<LogEntry[]>(() => logger.getEntries().reverse());

  useEffect(() => {
    if (!visible) return;
    setEntries(logger.getEntries().reverse());
    const unsubscribe = logger.subscribe(() => {
      setEntries(logger.getEntries().reverse());
    });
    return unsubscribe;
  }, [visible]);

  const handleExport = async () => {
    const text = logger.exportAsText();
    if (!text) return;
    await Share.share({
      title: 'Логи приложения Чекер заправок',
      message: text,
    });
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>
            Логи клиента ({entries.length})
          </Text>
          <View style={styles.headerActions}>
            <Pressable
              onPress={handleExport}
              style={[styles.smallBtn, { backgroundColor: theme.surfaceSecondary }]}
            >
              <Text style={[styles.smallBtnText, { color: theme.text }]}>Экспорт</Text>
            </Pressable>
            <Pressable
              onPress={() => logger.clear()}
              style={[styles.smallBtn, { backgroundColor: theme.surfaceSecondary }]}
            >
              <Text style={[styles.smallBtnText, { color: theme.text }]}>Очистить</Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              style={[styles.smallBtn, { backgroundColor: theme.primary }]}
            >
              <Text style={[styles.smallBtnText, { color: theme.primaryText }]}>Закрыть</Text>
            </Pressable>
          </View>
        </View>

        <FlatList
          data={entries}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
              Логов пока нет.
            </Text>
          }
          renderItem={({ item }) => (
            <View
              style={[
                styles.logCard,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <View style={styles.logMetaRow}>
                <Text style={[styles.levelBadge, { color: LEVEL_COLORS[item.level] }]}>
                  {item.level.toUpperCase()}
                </Text>
                <Text style={[styles.tagText, { color: theme.textSecondary }]}>
                  [{item.tag}]
                </Text>
                <Text style={[styles.timeText, { color: theme.textSecondary }]}>
                  {item.timestamp.slice(11, 19)}
                </Text>
              </View>
              <Text style={[styles.logMessage, { color: theme.text }]}>{item.message}</Text>
              {item.data && (
                <Text style={[styles.logData, { color: theme.textSecondary }]}>
                  {JSON.stringify(item.data)}
                </Text>
              )}
            </View>
          )}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 48,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    gap: 6,
  },
  smallBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  listContent: {
    padding: 16,
    gap: 8,
  },
  emptyText: {
    textAlign: 'center',
    marginTop: 40,
    fontSize: 14,
  },
  logCard: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  logMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  levelBadge: {
    fontSize: 11,
    fontWeight: '800',
  },
  tagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  timeText: {
    fontSize: 11,
    marginLeft: 'auto',
  },
  logMessage: {
    fontSize: 13,
    fontWeight: '500',
  },
  logData: {
    fontSize: 11,
    fontFamily: 'monospace',
  },
});
