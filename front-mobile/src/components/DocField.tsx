import React, { useState } from 'react';
import { Pressable, View, ActivityIndicator } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Paperclip, FileCheck2, Trash2 } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { Txt } from './Txt';
import { useToast } from '../store/Toast';
import { uploadDocument } from '../api/realApi';
import type { DocMeta } from '../types';

const MAX_SIZE = 10 * 1024 * 1024;
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png'];

export function DocField({
  label,
  value,
  onChange,
  category = 'other',
  requestType,
  requestId,
  offerId,
  context,
  deferUpload = false,
}: {
  label: string;
  value: DocMeta | null;
  onChange: (d: DocMeta | null) => void;
  category?: string;
  requestType?: 'TRANSIT';
  requestId?: string;
  offerId?: string;
  /** Explicit upload context forwarded to the backend so routing is deterministic. */
  context?: string;
  /** When true, picking a file stores it locally without uploading — the
   *  caller uploads it later once the owning entity (request/offer) exists. */
  deferUpload?: boolean;
}) {
  const { colors } = useTheme();
  const { t } = useLang();
  const toast = useToast();
  const [uploading, setUploading] = useState(false);

  const pick = async () => {
    if (uploading) return;
    try {
      const res = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        type: ['application/pdf', 'image/jpeg', 'image/png'],
      });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      if (a.size && a.size > MAX_SIZE) {
        toast.show(t('doc.tooLarge'), undefined, 'error');
        return;
      }
      const mime = a.mimeType ?? '';
      if (mime && !ALLOWED.includes(mime)) {
        toast.show(t('doc.unsupported'), undefined, 'error');
        return;
      }
      if (deferUpload) {
        // Keep the picked file locally; the parent uploads it once the
        // request/offer id is known (backend requires a real foreign key).
        onChange({
          name: a.name ?? 'document',
          size: a.size ?? null,
          mimeType: a.mimeType ?? null,
          status: 'pending',
          localFile: {
            uri: a.uri,
            name: a.name ?? 'document',
            mimeType: a.mimeType,
            size: a.size,
          },
        });
        return;
      }
      setUploading(true);
      try {
        const doc = await uploadDocument(
          { uri: a.uri, name: a.name, mimeType: a.mimeType, size: a.size },
          category,
          { requestType, requestId, offerId, context },
        );
        onChange({ name: doc.originalName, size: doc.size, mimeType: doc.mimeType, id: doc.id, status: doc.isValid ? 'approved' : 'pending' });
        toast.show(t('toast.docUploaded'), a.name);
      } catch (e: any) {
        toast.show(e?.message ?? t('doc.uploadError'), undefined, 'error');
      } finally {
        setUploading(false);
      }
    } catch {
      toast.show(t('doc.pickError'), undefined, 'error');
    }
  };

  const size = value?.size ? ` (${Math.max(1, Math.round(value.size / 1024))} ${t('doc.kb')})` : '';
  return (
    <View style={{ gap: 6 }}>
      <Txt w="semibold" size={13} color={colors.textSec}>{label}</Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          onPress={pick}
          disabled={uploading}
          style={{
            flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1.4,
            borderStyle: 'dashed', borderColor: value ? colors.ok : colors.fieldBorder,
            backgroundColor: value ? colors.okSoft : colors.fieldBg,
            opacity: uploading ? 0.6 : 1,
          }}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={colors.blue} />
          ) : value ? (
            <FileCheck2 size={22} color={colors.ok} />
          ) : (
            <Paperclip size={22} color={colors.blue} />
          )}
          <View style={{ flex: 1 }}>
            <Txt w="semibold" size={13.5} numberOfLines={1}>{value ? `${value.name}${size}` : t('doc.attach')}</Txt>
            <Txt size={11.5} color={colors.textSec}>{value ? t('doc.replace') : t('doc.none')}</Txt>
          </View>
        </Pressable>
        {value && !uploading && (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityLabel={t('doc.remove')} style={{ padding: 10 }}>
            <Trash2 size={18} color={colors.danger} />
          </Pressable>
        )}
      </View>
      <Txt size={11.5} color={colors.textSec}>{t('doc.rules')}</Txt>
    </View>
  );
}