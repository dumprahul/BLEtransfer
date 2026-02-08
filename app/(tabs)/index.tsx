import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { Colors } from '@/constants/theme';

const isExpoGo = Constants.appOwnership === 'expo';

// BLE Handshake UUIDs
const SERVICE_UUID = '0000fff0-0000-1000-8000-00805f9b34fb';
const CHAR_UUID = '0000fff1-0000-1000-8000-00805f9b34fb';
const MSG_HANDSHAKE_1 = 'HANDSHAKE_1_ANDROID';
const MSG_HANDSHAKE_2 = 'HANDSHAKE_2_IPHONE';
const MSG_HANDSHAKE_DONE = 'HANDSHAKE_2_COMPLETE';

type Mode = 'idle' | 'advertise' | 'scan';
type HandshakeStep = 'idle' | 'connecting' | 'read' | 'write' | 'read2' | 'done' | 'error';

// Base64 for BLE characteristic values
function strToBase64(str: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < str.length; i += 3) {
    const a = str.charCodeAt(i);
    const b = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
    const c = i + 2 < str.length ? str.charCodeAt(i + 2) : 0;
    result += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)] + chars[((b & 15) << 2) | (c >> 6)] + chars[c & 63];
  }
  const pad = str.length % 3;
  if (pad === 1) result = result.slice(0, -2) + '==';
  else if (pad === 2) result = result.slice(0, -1) + '=';
  return result;
}
function base64ToStr(b64: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  b64 = b64.replace(/=+$/, '');
  for (let i = 0; i < b64.length; i += 4) {
    const a = chars.indexOf(b64[i]);
    const b = chars.indexOf(b64[i + 1]);
    const c = chars.indexOf(b64[i + 2]);
    const d = chars.indexOf(b64[i + 3]);
    if (a === -1 || b === -1) break;
    result += String.fromCharCode((a << 2) | (b >> 4));
    if (c !== -1) result += String.fromCharCode(((b & 15) << 4) | (c >> 2));
    if (d !== -1) result += String.fromCharCode(((c & 3) << 6) | d);
  }
  return result;
}

export default function HomeScreen() {
  const colorScheme = useColorScheme();
  const [mode, setMode] = useState<Mode>('idle');
  const [logs, setLogs] = useState<string[]>([]);
  const [handshakeStep, setHandshakeStep] = useState<HandshakeStep>('idle');
  const [bleReady, setBleReady] = useState<boolean | null>(null);
  const bleManagerRef = useRef<any>(null);
  const peripheralRef = useRef<any>(null);
  const notifyIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isDark = colorScheme === 'dark';
  const colors = Colors[colorScheme ?? 'light'];
  const buttonBg = isDark ? '#2D7BF6' : '#0066FF';
  const cardBg = isDark ? '#1E293B' : '#F8FAFC';
  const textColor = isDark ? '#F1F5F9' : '#0F172A';
  const mutedColor = isDark ? '#94A3B8' : '#64748B';

  const addLog = useCallback((msg: string) => {
    setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
  }, []);

  useEffect(() => {
    if (isExpoGo) {
      setBleReady(false);
      return;
    }
    const init = async () => {
      try {
        const { BleManager } = await import('react-native-ble-plx');
        bleManagerRef.current = new BleManager();
        setBleReady(true);
        addLog('BLE Central ready');
      } catch (e) {
        addLog('BLE init failed: ' + (e as Error).message);
        setBleReady(false);
      }
    };
    init();
    return () => {
      bleManagerRef.current?.destroy?.();
      peripheralRef.current?.stop?.();
    };
  }, [addLog]);

  // --- Advertise (OnePlus / Peripheral) ---
  const startAdvertise = useCallback(async () => {
    if (Platform.OS === 'android') {
      try {
        const BLEPeripheral = (await import('@naturalclar/react-native-ble-peripheral')).default;
        BLEPeripheral.setName('BLE-Handshake');
        BLEPeripheral.addService(SERVICE_UUID, true);
        BLEPeripheral.addCharacteristicToService(SERVICE_UUID, CHAR_UUID, 16 | 1, 8 | 2 | 16);
        await BLEPeripheral.start();
        peripheralRef.current = BLEPeripheral;
        setMode('advertise');
        addLog('Advertising (Android - OnePlus)');
        const msgBytes = Array.from(new TextEncoder().encode(MSG_HANDSHAKE_1)) as number[];
        notifyIntervalRef.current = setInterval(() => {
          try {
            BLEPeripheral.sendNotificationToDevices(SERVICE_UUID, CHAR_UUID, msgBytes);
          } catch {}
        }, 2000);
      } catch (e) {
        addLog('Android peripheral failed: ' + (e as Error).message);
      }
      return;
    }

    try {
      const Peripheral = (await import('react-native-peripheral')).default;
      const { Service, Characteristic } = await import('react-native-peripheral');
        let writtenValue = '';

        const ch = new Characteristic({
          uuid: CHAR_UUID,
          properties: ['read', 'write', 'notify'],
          permissions: ['readable', 'writeable'],
          onReadRequest: async () => strToBase64(MSG_HANDSHAKE_1),
          onWriteRequest: async (value: string) => {
            writtenValue = base64ToStr(value);
            addLog('Received from iPhone: ' + writtenValue);
            if (writtenValue === MSG_HANDSHAKE_2) {
              ch.notify(strToBase64(MSG_HANDSHAKE_DONE));
              addLog('Sent: ' + MSG_HANDSHAKE_DONE);
            }
          },
        });

        const service = new Service({
          uuid: SERVICE_UUID,
          characteristics: [ch],
        });

      Peripheral.onStateChanged(async (state: string) => {
        if (state === 'poweredOn') {
          await Peripheral.addService(service);
          await Peripheral.startAdvertising({
            name: 'BLE-Handshake',
            serviceUuids: [SERVICE_UUID],
          });
          peripheralRef.current = Peripheral;
          setMode('advertise');
          addLog('Advertising (iOS peripheral)');
        }
      });
    } catch (e) {
      addLog('iOS peripheral failed: ' + (e as Error).message);
    }
  }, [addLog]);

  const stopAdvertise = useCallback(async () => {
    if (notifyIntervalRef.current) {
      clearInterval(notifyIntervalRef.current);
      notifyIntervalRef.current = null;
    }
    try {
      const p = peripheralRef.current;
      if (p) {
        if (Platform.OS === 'android') p.stop();
        else await p.stopAdvertising();
      }
    } catch {}
    peripheralRef.current = null;
    setMode('idle');
    addLog('Stopped advertising');
  }, [addLog]);

  // --- Scan & Connect (iPhone / Central) ---
  const startScanAndHandshake = useCallback(async () => {
    const manager = bleManagerRef.current;
    if (!manager) return;

    setHandshakeStep('connecting');
    addLog('Scanning for BLE devices...');

    return new Promise<void>((resolve) => {
      manager.startDeviceScan([SERVICE_UUID], { allowDuplicates: false }, async (err: any, device: any) => {
        if (err || !device) return;

        manager.stopDeviceScan();
        addLog('Found: ' + device.name || device.id);

        try {
          const connected = await manager.connectToDevice(device.id);
          addLog('Connected');
          setHandshakeStep('read');

          const services = await connected.discoverAllServicesAndCharacteristics();
          const service = services.find((s: any) => s.uuid.toLowerCase() === SERVICE_UUID.toLowerCase());
          const char = service?.characteristics?.find((c: any) => c.uuid.toLowerCase() === CHAR_UUID.toLowerCase());

          if (!char) {
            addLog('Service/char not found');
            setHandshakeStep('error');
            resolve();
            return;
          }

          let msg1 = '';
          try {
            const value1 = await connected.readCharacteristicForService(service.uuid, char.uuid);
            msg1 = base64ToStr(value1.value);
            if (msg1) addLog('Read: ' + msg1);
          } catch (_) {}
          if (!msg1) {
            addLog('Waiting for notify (Android sends periodically)...');
            await new Promise<void>((res) => {
              const sub = connected.monitorCharacteristicForService(service.uuid, char.uuid, (e: any) => {
                msg1 = base64ToStr(e.value);
                if (msg1) {
                  addLog('Received: ' + msg1);
                  sub.remove();
                  res();
                }
              });
              setTimeout(() => {
                sub.remove();
                res();
              }, 6000);
            });
          }
          setHandshakeStep('write');

          await connected.writeCharacteristicWithResponseForService(
            service.uuid,
            char.uuid,
            strToBase64(MSG_HANDSHAKE_2)
          );
          addLog('Wrote: ' + MSG_HANDSHAKE_2);
          setHandshakeStep('read2');

          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            manager.cancelDeviceConnection(device.id).catch(() => {});
            resolve();
          };

          const monitor = connected.monitorCharacteristicForService(
            service.uuid,
            char.uuid,
            (e: any) => {
              const msg = base64ToStr(e.value);
              addLog('Received: ' + msg);
              if (msg === MSG_HANDSHAKE_DONE) {
                setHandshakeStep('done');
                finish();
              }
            }
          );

          setTimeout(async () => {
            monitor.remove();
            if (!done) {
              try {
                const v = await connected.readCharacteristicForService(service.uuid, char.uuid);
                const msg = base64ToStr(v.value);
                addLog('Read again: ' + msg);
                if (msg === MSG_HANDSHAKE_DONE) setHandshakeStep('done');
              } catch (_) {}
              finish();
            }
          }, 5000);
        } catch (e) {
          addLog('Error: ' + (e as Error).message);
          setHandshakeStep('error');
          resolve();
        }
      });

      setTimeout(() => {
        manager.stopDeviceScan();
        if (handshakeStep === 'connecting') {
          setHandshakeStep('error');
          addLog('Scan timeout');
        }
        resolve();
      }, 15000);
    });
  }, [addLog]);

  const resetScan = useCallback(() => {
    setHandshakeStep('idle');
    bleManagerRef.current?.stopDeviceScan?.();
  }, []);

  if (bleReady === null) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={buttonBg} />
      </View>
    );
  }

  if (isExpoGo) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.card, { backgroundColor: cardBg }]}>
          <Text style={[styles.errorTitle, { color: textColor }]}>Development Build Required</Text>
          <Text style={[styles.errorText, { color: mutedColor }]}>
            BLE requires a development build. Run: npx expo run:ios or npx expo run:android
          </Text>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: textColor }]}>BLE Handshake</Text>
        <Text style={[styles.subtitle, { color: mutedColor }]}>
          iPhone ↔ OnePlus 2-way handshake
        </Text>
      </View>

      {/* OnePlus: Advertise */}
      <View style={[styles.section, { backgroundColor: cardBg }]}>
        <Text style={[styles.sectionTitle, { color: textColor }]}>
          Step 1: OnePlus — Advertise
        </Text>
        <Text style={[styles.sectionDesc, { color: mutedColor }]}>
          Start BLE service so iPhone can find and connect
        </Text>
        {mode !== 'advertise' ? (
          <TouchableOpacity style={[styles.btn, { backgroundColor: buttonBg }]} onPress={startAdvertise}>
            <Text style={styles.btnText}>Start Advertising</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={[styles.btn, styles.btnOutline, { borderColor: mutedColor }]} onPress={stopAdvertise}>
            <Text style={[styles.btnText, { color: mutedColor }]}>Stop Advertising</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* iPhone: Scan & Connect */}
      <View style={[styles.section, { backgroundColor: cardBg }]}>
        <Text style={[styles.sectionTitle, { color: textColor }]}>
          Step 2: iPhone — Scan & Connect
        </Text>
        <Text style={[styles.sectionDesc, { color: mutedColor }]}>
          Scan, read message, write response, receive handshake complete
        </Text>
        {handshakeStep === 'idle' || handshakeStep === 'error' ? (
          <TouchableOpacity style={[styles.btn, { backgroundColor: buttonBg }]} onPress={startScanAndHandshake}>
            <Text style={styles.btnText}>Scan & Handshake</Text>
          </TouchableOpacity>
        ) : handshakeStep === 'done' ? (
          <View style={styles.successRow}>
            <View style={[styles.successDot, { backgroundColor: '#22C55E' }]} />
            <Text style={[styles.successText, { color: textColor }]}>Handshake complete!</Text>
          </View>
        ) : (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={buttonBg} />
            <Text style={[styles.statusText, { color: mutedColor }]}>
              {handshakeStep === 'connecting' && 'Scanning...'}
              {handshakeStep === 'read' && 'Reading...'}
              {handshakeStep === 'write' && 'Writing...'}
              {handshakeStep === 'read2' && 'Waiting for response...'}
            </Text>
          </View>
        )}
        {(handshakeStep === 'done' || handshakeStep === 'error') && (
          <TouchableOpacity style={[styles.btnSmall, { borderColor: mutedColor }]} onPress={resetScan}>
            <Text style={[styles.btnSmallText, { color: mutedColor }]}>Reset</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Logs */}
      <View style={[styles.logSection, { backgroundColor: cardBg }]}>
        <Text style={[styles.logTitle, { color: textColor }]}>Logs</Text>
        {logs.slice(-8).map((log, i) => (
          <Text key={i} style={[styles.logLine, { color: mutedColor }]} numberOfLines={2}>
            {log}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 24, paddingBottom: 48 },
  header: { marginBottom: 24 },
  title: { fontSize: 28, fontWeight: '700', marginBottom: 4 },
  subtitle: { fontSize: 15 },
  section: {
    padding: 20,
    borderRadius: 16,
    marginBottom: 16,
  },
  sectionTitle: { fontSize: 18, fontWeight: '600', marginBottom: 4 },
  sectionDesc: { fontSize: 14, marginBottom: 16 },
  btn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnOutline: {
    backgroundColor: 'transparent',
    borderWidth: 1,
  },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  btnSmall: {
    marginTop: 12,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  btnSmallText: { fontSize: 14, fontWeight: '600' },
  successRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  successDot: { width: 8, height: 8, borderRadius: 4 },
  successText: { fontSize: 16, fontWeight: '600' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusText: { fontSize: 14 },
  logSection: { padding: 16, borderRadius: 12 },
  logTitle: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  logLine: { fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', marginBottom: 2 },
  card: { padding: 24, borderRadius: 16, alignItems: 'center' },
  errorTitle: { fontSize: 18, fontWeight: '600', marginBottom: 8 },
  errorText: { fontSize: 14, textAlign: 'center', lineHeight: 22 },
});
