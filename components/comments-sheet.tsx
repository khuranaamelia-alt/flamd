import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/text';
import { useAuthContext } from '@/contexts/AuthProvider';
import {
  addComment,
  deleteComment,
  getComments,
  getUser,
  type CommentDocument,
} from '@/lib/firestore';

const SHEET_HEIGHT = Dimensions.get('window').height * 0.75;

type CommentsSheetProps = {
  visible: boolean;
  onClose: () => void;
  postId: string;
  postOwnerId: string;
  onCountChange: (delta: number) => void;
};

export function CommentsSheet({
  visible,
  onClose,
  postId,
  postOwnerId,
  onCountChange,
}: CommentsSheetProps) {
  const insets = useSafeAreaInsets();
  const { user } = useAuthContext();
  const uid = user?.uid;

  const [loading, setLoading] = useState(false);
  const [comments, setComments] = useState<CommentDocument[]>([]);
  const [username, setUsername] = useState('user');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [list, profile] = await Promise.all([
          getComments(postId),
          uid ? getUser(uid) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setComments(list);
        setUsername(profile?.username || profile?.displayName || 'user');
      } catch (e) {
        console.error(e);
        if (!cancelled) {
          Alert.alert('Could not load comments', 'Please try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [visible, postId, uid]);

  const handleDelete = useCallback(
    async (comment: CommentDocument) => {
      try {
        await deleteComment(postId, comment.id);
        setComments((prev) => prev.filter((c) => c.id !== comment.id));
        onCountChange(-1);
      } catch (e) {
        console.error(e);
        Alert.alert('Could not delete comment', 'Please try again.');
      }
    },
    [onCountChange, postId],
  );

  const onLongPress = useCallback(
    (comment: CommentDocument) => {
      const canDelete = (!!uid && comment.userId === uid) || (!!uid && uid === postOwnerId);
      if (!canDelete) return;
      Alert.alert('Delete comment?', undefined, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void handleDelete(comment);
          },
        },
      ]);
    },
    [handleDelete, postOwnerId, uid],
  );

  const onSend = useCallback(async () => {
    const text = draft.trim();
    if (!uid || !text || sending) return;
    setSending(true);
    try {
      const created = await addComment(postId, uid, username, text);
      setComments((prev) => [...prev, created]);
      setDraft('');
      onCountChange(1);
    } catch (e) {
      console.error(e);
      const msg = e instanceof Error ? e.message : 'Please try again.';
      Alert.alert('Could not send comment', msg);
    } finally {
      setSending(false);
    }
  }, [draft, onCountChange, postId, sending, uid, username]);

  const sendDisabled = !draft.trim() || sending || !uid;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.overlay} onPress={onClose} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
            <View style={styles.header}>
              <Text style={styles.title}>Comments</Text>
              <Pressable onPress={onClose} hitSlop={12}>
                <Text style={styles.close}>Close</Text>
              </Pressable>
            </View>

            {loading ? (
              <View style={styles.centered}>
                <ActivityIndicator color="#FF4B1F" />
              </View>
            ) : (
              <FlatList
                data={comments}
                keyExtractor={(item) => item.id}
                style={styles.list}
                contentContainerStyle={
                  comments.length === 0 ? styles.listEmpty : styles.listContent
                }
                ListEmptyComponent={
                  <Text style={styles.empty}>No comments yet. Be the first 🔥</Text>
                }
                renderItem={({ item }) => (
                  <Pressable onLongPress={() => onLongPress(item)}>
                    <View style={styles.comment}>
                      <Text style={styles.commentUser}>{item.username}</Text>
                      <Text style={styles.commentText}>{item.text}</Text>
                    </View>
                  </Pressable>
                )}
              />
            )}

            <View style={styles.inputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                maxLength={300}
                placeholder="Add a comment..."
                placeholderTextColor="#666666"
                style={styles.input}
                editable={!sending}
              />
              <Pressable
                onPress={() => void onSend()}
                disabled={sendDisabled}
                style={[styles.send, sendDisabled ? styles.sendDisabled : null]}>
                <Text style={styles.sendText}>Send</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    height: SHEET_HEIGHT,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  title: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 18,
  },
  close: {
    color: '#888888',
    fontWeight: '800',
    fontSize: 15,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  listEmpty: {
    flexGrow: 1,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    color: '#666666',
    fontWeight: '700',
    fontSize: 14,
    textAlign: 'center',
  },
  comment: {
    marginBottom: 14,
  },
  commentUser: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 14,
    marginBottom: 4,
  },
  commentText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  input: {
    flex: 1,
    backgroundColor: '#111111',
    color: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontWeight: '600',
    fontSize: 15,
  },
  send: {
    backgroundColor: '#FF4B1F',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sendDisabled: {
    opacity: 0.4,
  },
  sendText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 14,
  },
});
