// LINE parity: group talk rows prefix the last sender's name.
import 'package:flutter_test/flutter_test.dart';
import 'package:luno_messenger/pages/chats.dart';
import 'package:luno_messenger/util/app_l10n.dart';

void main() {
  group('listPreviewOf', () {
    Map<String, dynamic> room({
      String kind = 'group',
      Map<String, dynamic>? last,
      List<dynamic>? members,
    }) {
      return {
        'id': 'c1',
        'kind': kind,
        'title': '모임방',
        'last_message': last,
        'members': members ??
            [
              {'id': 'me', 'display_name': '나'},
              {'id': 'u2', 'display_name': '철수'},
            ],
      };
    }

    test('group row prefixes the sender name', () {
      expect(
        listPreviewOf(
            room(
                last: {'kind': 'text', 'body': '안녕', 'sender_id': 'u2'}),
            'ko',
            'me'),
        '철수: 안녕',
      );
    });

    test('own message shows no prefix', () {
      expect(
        listPreviewOf(
            room(last: {'kind': 'text', 'body': '안녕', 'sender_id': 'me'}),
            'ko',
            'me'),
        '안녕',
      );
    });

    test('1:1 row shows no prefix', () {
      expect(
        listPreviewOf(
            room(
                kind: 'direct',
                last: {'kind': 'text', 'body': '안녕', 'sender_id': 'u2'}),
            'ko',
            'me'),
        '안녕',
      );
    });

    test('unknown sender shows no prefix', () {
      expect(
        listPreviewOf(
            room(last: {'kind': 'text', 'body': '안녕', 'sender_id': 'ghost'}),
            'ko',
            'me'),
        '안녕',
      );
    });

    test('non-text kinds keep the label after the name', () {
      expect(
        listPreviewOf(
            room(
                last: {'kind': 'image', 'body': 'IMG_1.jpg', 'sender_id': 'u2'}),
            'ko',
            'me'),
        '철수: ${stringsFor('ko').camPhoto}',
      );
    });

    test('unsent message shows no prefix', () {
      expect(
        listPreviewOf(
            room(
                last: {
                  'kind': 'text',
                  'body': '',
                  'sender_id': 'u2',
                  'unsent': true
                }),
            'ko',
            'me'),
        stringsFor('ko').chatsTypeHint,
      );
    });

    test('server-provided sender_name is used directly', () {
      expect(
        listPreviewOf(
            room(
                last: {
                  'kind': 'text',
                  'body': 'hi',
                  'sender_id': 'u9',
                  'sender_name': '영희'
                }),
            'ko',
            'me'),
        '영희: hi',
      );
    });

    test('bot sender keeps the [BOT] suffix', () {
      expect(
        listPreviewOf(
            room(
                members: [
                  {'id': 'me', 'display_name': '나'},
                  {'id': 'b1', 'display_name': '알림봇', 'kind': 'bot'},
                ],
                last: {'kind': 'text', 'body': '공지', 'sender_id': 'b1'}),
            'ko',
            'me'),
        '알림봇 [BOT]: 공지',
      );
    });
  });
}
