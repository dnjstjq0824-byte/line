// Route: /settings — LINE-style grouped list over real LUNO actions only.
// Profile row, personal info, chat, device, and account sections. Every row
// either navigates to a working page, edits a real (server or local)
// setting, or opens a working dialog. Rows without a backend (account move,
// chat backup, shop, watch) are omitted rather than faked.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:permission_handler/permission_handler.dart';

import '../design/responsive.dart';
import '../design/v3.dart';
import '../state/session.dart';
import '../theme/luno_theme.dart';
import '../util/app_permissions.dart';
import '../util/app_update.dart';
import '../util/app_l10n.dart';

class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key});

  @override
  Widget build(BuildContext context) {
    final session = SessionScope.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    final ink = dark ? LunoDark.textPrimary : LunoLight.textPrimary;
    final sub = dark ? LunoDark.textSecondary : LunoLight.textSecondary;
    final name = session.selfName.isEmpty ? context.l10n.myProfile : session.selfName;
    final status = session.selfStatusMessage.isEmpty
        ? context.l10n.profileUnset
        : session.selfStatusMessage;
    final searchable =
        session.myPrefs['searchable_by_id'] as bool? ?? true;
    final linkPreviews =
        session.myPrefs['link_previews'] as bool? ?? true;
    return ListView(
      children: [
        PageColumn(
          children: [
            Masthead(title: context.l10n.settingsTitle),
            _ProfileRow(
                name: name, status: status, ink: ink, sub: sub, dark: dark),
            _Section(
              title: context.l10n.settingsPrivacy,
              sub: sub,
              children: [
                _ToggleRow(
                  switchKey: const ValueKey('id-search-toggle'),
                  title: context.l10n.privacyIdAdd,
                  description:
                      context.l10n.privacyIdAddDesc,
                  value: searchable,
                  enabled: session.prefsLoaded,
                  ink: ink,
                  sub: sub,
                  onChanged: session.setSearchableById,
                ),
                const _RowDivider(),
                _ToggleRow(
                  switchKey: const ValueKey('link-preview-toggle'),
                  title: context.l10n.settingsLinkPreview,
                  description: context.l10n.settingsLinkPreviewDesc,
                  value: linkPreviews,
                  enabled: session.prefsLoaded,
                  ink: ink,
                  sub: sub,
                  onChanged: session.setLinkPreviews,
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.download,
                  title: context.l10n.settingsExport,
                  subtitle: context.l10n.settingsExportDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  onTap: session.exportGdprData,
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.privacy_tip_outlined,
                  title: context.l10n.privacyTitle,
                  subtitle: context.l10n.settingsPrivacyDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => context.go('/privacy'),
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.shield_outlined,
                  title: context.l10n.reportHistoryTitle,
                  subtitle: context.l10n.settingsReportsDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => context.go('/reports'),
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.support_agent,
                  title: context.l10n.supportTitle,
                  subtitle: context.l10n.settingsSupportDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => context.go('/support'),
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.lock_outline,
                  title: context.l10n.settingsEncryption,
                  subtitle: context.l10n.settingsEncryptionDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => context.go('/e2ee'),
                ),
              ],
            ),
            _Section(
              title: context.l10n.navChats,
              sub: sub,
              children: [
                _ToggleRow(
                  switchKey: const ValueKey('notify-toggle'),
                  title: context.l10n.settingsNotify,
                  description: context.l10n.settingsNotifyDesc,
                  value: session.notifyEnabled,
                  enabled: true,
                  ink: ink,
                  sub: sub,
                  onChanged: (v) {
                    final ctl =
                        SessionScope.of(context, listen: false);
                    if (!v) {
                      ctl.setNotifyEnabled(false);
                      return;
                    }
                    withPermissions(
                      context,
                      permissions: [
                        (Permission.notification, context.l10n.settingsNotifyPerm,
                            context.l10n.settingsNotifyPermDesc),
                      ],
                      action: () async => ctl.setNotifyEnabled(true),
                    );
                  },
                ),
                const _RowDivider(),
                _ToggleRow(
                  switchKey: const ValueKey('auto-translate-toggle'),
                  title: context.l10n.settingsAutoTranslate,
                  description: session.translateConfigured
                      ? context.l10n.settingsAutoTranslateDesc
                      : context.l10n.settingsTranslatePreparing,
                  value: session.autoTranslate,
                  enabled: true,
                  ink: ink,
                  sub: sub,
                  onChanged: (v) => SessionScope.of(context, listen: false)
                      .setAutoTranslate(v),
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.translate,
                  title: context.l10n.settingsTargetLang,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  trailing: session.translateConfigured
                      ? DropdownButton<String>(
                          value: session.translateLanguages
                                  .contains(session.targetTranslateLang)
                              ? session.targetTranslateLang
                              : null,
                          underline: const SizedBox(),
                          items: [
                            for (final lang in session.translateLanguages)
                              DropdownMenuItem(
                                  value: lang,
                                  child: Text(_translateLangLabel(lang, session.locale))),
                          ],
                          onChanged: (v) {
                            if (v != null) {
                              SessionScope.of(context, listen: false)
                                  .setTargetTranslateLang(v);
                            }
                          },
                        )
                      : Text(context.l10n.translatePreparing,
                          style: TextStyle(fontSize: 13, color: sub)),
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.language,
                  title: context.l10n.settingsLanguage,
                  subtitle: context.l10n.settingsLanguageDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  trailing: DropdownButton<String>(
                    value: session.locale,
                    underline: const SizedBox(),
                    items: [
                      for (final code in appLocaleCodes)
                        DropdownMenuItem(
                            value: code,
                            child: Text(appLocaleNames[code] ?? code)),
                    ],
                    onChanged: (v) {
                      if (v != null) {
                        SessionScope.of(context, listen: false).setLocale(v);
                      }
                    },
                  ),
                ),
                // E2EE lives once, under privacy (it was listed twice).
              ],
            ),
            _Section(
              title: context.l10n.deviceWord,
              sub: sub,
              children: [
                _ActionRow(
                  icon: Icons.qr_code_scanner,
                  title: context.l10n.settingsQrApprove,
                  subtitle: context.l10n.settingsQrApproveDesc,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => _qrDialog(context),
                ),
                const _RowDivider(),
                _ActionRow(
                  rowKey: const ValueKey('agent-api-keys-row'),
                  icon: Icons.vpn_key_outlined,
                  title: context.l10n.agentKeyTitle,
                  subtitle: context.l10n.agentKeySubtitle,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => _agentKeysDialog(context),
                ),
                const _RowDivider(),
                _ActionRow(
                  rowKey: const ValueKey('room-webhooks-row'),
                  icon: Icons.webhook_outlined,
                  title: context.l10n.roomWebhookTitle,
                  subtitle: context.l10n.roomWebhookSubtitle,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  chevron: true,
                  onTap: () => _roomWebhooksDialog(context),
                ),
              ],
            ),
            _Section(
              title: context.l10n.settingsAppInfo,
              sub: sub,
              children: [
                _ActionRow(
                  icon: Icons.system_update,
                  title: context.l10n.settingsAppUpdate,
                  subtitle: _updateSubtitle(session),
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  danger: session.appUpdate == UpdateKind.force,
                  chevron: true,
                  onTap: session.checkForUpdate,
                ),
              ],
            ),
            _Section(
              title: context.l10n.accountWord,
              sub: sub,
              children: [
                _ActionRow(
                  icon: Icons.logout,
                  title: context.l10n.mvLogout,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  onTap: session.logout,
                ),
                const _RowDivider(),
                _ActionRow(
                  icon: Icons.delete_forever_outlined,
                  title: context.l10n.settingsDeleteAccount,
                  subtitle: context.l10n.settingsDeleteWarn,
                  ink: ink,
                  sub: sub,
                  dark: dark,
                  danger: true,
                  chevron: true,
                  onTap: () => _confirmDeleteAccount(context, session),
                ),
              ],
            ),
          ],
        ),
      ],
    );
  }
}

String _updateSubtitle(SessionController session) {
  switch (session.appUpdate) {
    case UpdateKind.force:
      return stringsFor(session.locale).appUpdateRequired(session.latestAppVersion);
    case UpdateKind.optional:
      return stringsFor(session.locale).appUpdateAvailable(session.latestAppVersion);
    case UpdateKind.none:
      if (session.latestAppVersion.isEmpty) return stringsFor(session.locale).settingsCheckUpdate;
      return stringsFor(session.locale).appUpToDate(session.currentAppVersion);
  }
}

class _ProfileRow extends StatelessWidget {
  final String name;
  final String status;
  final Color ink;
  final Color sub;
  final bool dark;
  const _ProfileRow({
    required this.name,
    required this.status,
    required this.ink,
    required this.sub,
    required this.dark,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => context.go('/profile'),
      borderRadius: BorderRadius.circular(HarborRadius.card),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
        child: Row(
          children: [
            IdentityTile(
              glyph: name,
              color: dark ? HarborDark.harbor : LunoBrand.deep,
              size: 48,
              photo: SessionScope.of(context).photoOf(
                  SessionScope.of(context).selfAvatarUrl),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(name,
                      style: TextStyle(
                          fontSize: HarborType.title,
                          fontWeight: FontWeight.w600,
                          color: ink)),
                  const SizedBox(height: 2),
                  Text(status,
                      style: TextStyle(fontSize: 13, color: sub)),
                ],
              ),
            ),
            Icon(Icons.chevron_right, color: sub),
          ],
        ),
      ),
    );
  }
}

class _Section extends StatelessWidget {
  final String title;
  final Color sub;
  final List<Widget> children;
  const _Section(
      {required this.title, required this.sub, required this.children});

  @override
  Widget build(BuildContext context) {
    // Grouped card per section (LINE/web settings style): the title sits
    // above, the rows live inside one rounded surface.
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Padding(
      padding: const EdgeInsets.only(top: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(left: 4, bottom: 6),
            child: Text(title,
                style: TextStyle(
                    fontSize: HarborType.small,
                    fontWeight: FontWeight.w700,
                    color: sub)),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              color: dark ? HarborDark.surface : Colors.white,
              borderRadius: BorderRadius.circular(HarborRadius.card),
              border: Border.all(color: dark ? HarborDark.channel : HarborLight.channel),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: children,
            ),
          ),
        ],
      ),
    );
  }
}

class _RowDivider extends StatelessWidget {
  const _RowDivider();

  @override
  Widget build(BuildContext context) => const Divider(height: 1);
}

class _ActionRow extends StatelessWidget {
  final Key? rowKey;
  final IconData icon;
  final String title;
  final String? subtitle;
  final Color ink;
  final Color sub;
  final bool dark;
  final bool danger;
  final bool chevron;
  final Widget? trailing;
  final VoidCallback? onTap;
  const _ActionRow({
    this.rowKey,
    required this.icon,
    required this.title,
    required this.ink,
    required this.sub,
    required this.dark,
    this.subtitle,
    this.danger = false,
    this.chevron = false,
    this.trailing,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final dangerColor = dark ? HarborDark.danger : HarborLight.danger;
    final titleColor = danger ? dangerColor : ink;
    return InkWell(
      key: rowKey,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(
          children: [
            Icon(icon,
                color: danger
                    ? dangerColor
                    : (dark ? HarborDark.harbor : HarborLight.harbor)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                          color: titleColor)),
                  if (subtitle != null) ...[
                    const SizedBox(height: 2),
                    Text(subtitle!,
                        style: TextStyle(fontSize: 13, color: sub)),
                  ],
                ],
              ),
            ),
            trailing ??
                (chevron && onTap != null
                    ? Icon(Icons.chevron_right, color: sub)
                    : const SizedBox.shrink()),
          ],
        ),
      ),
    );
  }
}

class _ToggleRow extends StatelessWidget {
  final Key switchKey;
  final String title;
  final String description;
  final bool value;
  final bool enabled;
  final Color ink;
  final Color sub;
  final ValueChanged<bool> onChanged;
  const _ToggleRow({
    required this.switchKey,
    required this.title,
    required this.description,
    required this.value,
    required this.enabled,
    required this.ink,
    required this.sub,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        color: ink)),
                const SizedBox(height: 2),
                Text(description,
                    style: TextStyle(fontSize: 13, color: sub)),
              ],
            ),
          ),
          Switch(
            key: switchKey,
            value: value,
            onChanged: enabled ? onChanged : null,
            activeThumbColor:
                dark ? LunoDark.primary : LunoLight.primary,
          ),
        ],
      ),
    );
  }
}

Future<void> _agentKeysDialog(BuildContext context) async {
  final session = SessionScope.of(context, listen: false);
  final l10n = context.l10n;
  final labelCtrl = TextEditingController();
  bool allowPost = true;
  bool busy = false;
  String? revealedToken;
  String? statusNote;
  bool loaded = false;

  await showDialog<void>(
    context: context,
    builder: (dialog) => StatefulBuilder(
      builder: (ctx, setState) {
        if (!loaded) {
          loaded = true;
          session.loadAgentKeys().then((_) {
            if (ctx.mounted) setState(() {});
          });
        }
        return AlertDialog(
          title: Text(l10n.agentKeyTitle),
          content: SizedBox(
            width: 360,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('agent-key-label-input'),
                    controller: labelCtrl,
                    decoration: InputDecoration(labelText: l10n.agentKeyLabelHint, isDense: true),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    children: [
                      ChoiceChip(
                        key: const ValueKey('agent-key-scope-read'),
                        label: Text(l10n.agentKeyReadOnly),
                        selected: !allowPost,
                        onSelected: busy ? null : (_) => setState(() => allowPost = false),
                      ),
                      ChoiceChip(
                        key: const ValueKey('agent-key-scope-write'),
                        label: Text(l10n.agentKeyReadWrite),
                        selected: allowPost,
                        onSelected: busy ? null : (_) => setState(() => allowPost = true),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  FilledButton(
                    key: const ValueKey('agent-key-issue-btn'),
                    onPressed: busy
                        ? null
                        : () async {
                            setState(() {
                              busy = true;
                              statusNote = null;
                            });
                            final tok = await session.issueAgentKey(
                              label: labelCtrl.text,
                              allowPost: allowPost,
                            );
                            if (!ctx.mounted) return;
                            setState(() {
                              busy = false;
                              revealedToken = tok;
                              if (tok != null && tok.isNotEmpty) {
                                labelCtrl.clear();
                              }
                            });
                          },
                    child: Text(l10n.agentKeyIssueBtn),
                  ),
                  if (revealedToken != null && revealedToken!.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(HarborRadius.control),
                        border: Border.all(color: Theme.of(ctx).colorScheme.primary.withValues(alpha: 0.4)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(l10n.agentKeyOnceWarn, style: const TextStyle(fontSize: HarborType.small, fontWeight: FontWeight.w600)),
                          const SizedBox(height: 6),
                          SelectableText(revealedToken!, style: const TextStyle(fontSize: HarborType.small)),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                              onPressed: () async {
                                await Clipboard.setData(ClipboardData(text: revealedToken!));
                                if (ctx.mounted) setState(() => statusNote = l10n.agentKeyCopiedNote);
                              },
                              child: Text(l10n.agentKeyCopyBtn),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                  if (statusNote != null) ...[
                    const SizedBox(height: 6),
                    Text(statusNote!, style: const TextStyle(fontSize: HarborType.small)),
                  ],
                  const SizedBox(height: 12),
                  if (session.agentKeys.isEmpty)
                    Text(l10n.agentKeyEmptyLabel, style: const TextStyle(fontSize: 12.5))
                  else
                    for (final k in session.agentKeys)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text((k['label'] as String?)?.isNotEmpty == true ? k['label'] as String : 'lunotalk-cli',
                                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                  Text(
                                    '${((k['ops'] as List?) ?? const []).contains('post') ? l10n.agentKeyReadWrite : l10n.agentKeyReadOnly} · ${k['revoked'] == true ? l10n.agentKeyRevokedLabel : l10n.agentKeyActiveLabel}',
                                    style: const TextStyle(fontSize: 11.5),
                                  ),
                                ],
                              ),
                            ),
                            if (k['revoked'] != true)
                              TextButton(
                                onPressed: busy
                                    ? null
                                    : () async {
                                        setState(() => busy = true);
                                        await session.revokeAgentKey(k['id'].toString());
                                        if (ctx.mounted) setState(() => busy = false);
                                      },
                                child: Text(l10n.agentKeyRevokeBtn),
                              ),
                          ],
                        ),
                      ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialog).pop(),
              child: Text(l10n.agentKeyCloseBtn),
            ),
          ],
        );
      },
    ),
  );
}

Future<void> _roomWebhooksDialog(BuildContext context) async {
  final session = SessionScope.of(context, listen: false);
  final l10n = context.l10n;
  final urlCtrl = TextEditingController();
  final rooms = session.chats
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .where((r) => '${r['id'] ?? ''}'.isNotEmpty)
      .toList();
  rooms.sort((a, b) => (a['kind'] == 'group' ? 0 : 1).compareTo(b['kind'] == 'group' ? 0 : 1));
  String selectedRoomId = rooms.isNotEmpty ? '${rooms.first['id']}' : '';
  bool busy = false;
  bool loaded = false;
  String? revealedSecret;
  String? statusNote;

  await showDialog<void>(
    context: context,
    builder: (dialog) => StatefulBuilder(
      builder: (ctx, setState) {
        if (!loaded) {
          loaded = true;
          if (selectedRoomId.isNotEmpty) {
            session.loadRoomWebhooks(selectedRoomId).then((_) {
              if (ctx.mounted) setState(() {});
            });
          }
        }
        return AlertDialog(
          title: Text(l10n.roomWebhookTitle),
          content: SizedBox(
            width: 360,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (rooms.isEmpty)
                    Text(l10n.roomWebhookNoRoomsLabel, style: const TextStyle(fontSize: 13))
                  else ...[
                    Text(l10n.roomWebhookRoomLabel, style: const TextStyle(fontSize: HarborType.small, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    DropdownButton<String>(
                      key: const ValueKey('room-webhook-room-select'),
                      isExpanded: true,
                      value: selectedRoomId,
                      items: rooms
                          .map((r) => DropdownMenuItem<String>(
                                value: '${r['id']}',
                                child: Text(
                                  '${(r['title'] ?? '').toString().isNotEmpty ? r['title'] : r['id']} (${r['kind'] ?? ''})',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ))
                          .toList(),
                      onChanged: busy
                          ? null
                          : (val) {
                              if (val == null || val == selectedRoomId) return;
                              setState(() {
                                selectedRoomId = val;
                                revealedSecret = null;
                                statusNote = null;
                              });
                              session.loadRoomWebhooks(val).then((_) {
                                if (ctx.mounted) setState(() {});
                              });
                            },
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      key: const ValueKey('room-webhook-url-input'),
                      controller: urlCtrl,
                      keyboardType: TextInputType.url,
                      decoration: InputDecoration(
                        labelText: l10n.roomWebhookUrlHint,
                        isDense: true,
                      ),
                    ),
                    const SizedBox(height: 10),
                    FilledButton(
                      key: const ValueKey('room-webhook-add-btn'),
                      onPressed: busy
                          ? null
                          : () async {
                              final raw = urlCtrl.text.trim();
                              if (raw.isEmpty || selectedRoomId.isEmpty) return;
                              setState(() {
                                busy = true;
                                revealedSecret = null;
                                statusNote = null;
                              });
                              final sec = await session.createRoomWebhook(
                                roomId: selectedRoomId,
                                endpointUrl: raw,
                              );
                              if (!ctx.mounted) return;
                              setState(() {
                                busy = false;
                                revealedSecret = sec;
                                if (sec != null && sec.isNotEmpty) {
                                  urlCtrl.clear();
                                } else if (session.error.isNotEmpty) {
                                  statusNote = session.error;
                                }
                              });
                            },
                      child: Text(l10n.roomWebhookAddBtn),
                    ),
                    if (revealedSecret != null && revealedSecret!.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Container(
                        key: const ValueKey('room-webhook-secret-once'),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(HarborRadius.control),
                          border: Border.all(color: Theme.of(ctx).colorScheme.primary.withValues(alpha: 0.4)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(l10n.roomWebhookSecretOnceWarn,
                                style: const TextStyle(fontSize: HarborType.small, fontWeight: FontWeight.w600)),
                            const SizedBox(height: 6),
                            SelectableText(revealedSecret!, style: const TextStyle(fontSize: HarborType.small)),
                            Align(
                              alignment: Alignment.centerRight,
                              child: TextButton(
                                onPressed: () async {
                                  await Clipboard.setData(ClipboardData(text: revealedSecret!));
                                  if (ctx.mounted) setState(() => statusNote = l10n.roomWebhookSecretCopied);
                                },
                                child: Text(l10n.agentKeyCopyBtn),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if ((statusNote ?? '').isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(statusNote!, style: const TextStyle(fontSize: HarborType.small)),
                    ],
                    if ((session.roomWebhookError ?? '').isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(session.roomWebhookError!,
                          style: TextStyle(fontSize: HarborType.small, color: Theme.of(ctx).colorScheme.error)),
                    ],
                    const SizedBox(height: 12),
                    if (session.roomWebhooks.isEmpty)
                      Text(l10n.roomWebhookEmptyLabel, style: const TextStyle(fontSize: 12.5))
                    else
                      for (final w in session.roomWebhooks)
                        Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(HarborRadius.control),
                            border: Border.all(color: Theme.of(ctx).dividerColor.withValues(alpha: 0.35)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              SelectableText('${w['endpoint_url'] ?? ''}',
                                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5)),
                              const SizedBox(height: 4),
                              Text(
                                w['last_delivered_at']?.toString().isNotEmpty == true
                                    ? 'HTTP ${w['last_status'] ?? 0} · ${w['last_delivered_at']}'
                                    : l10n.roomWebhookPendingLabel,
                                style: const TextStyle(fontSize: 11.5),
                              ),
                              if ('${w['last_error'] ?? ''}'.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  'last_error: ${w['last_error']}',
                                  style: TextStyle(fontSize: 11.5, color: Theme.of(ctx).colorScheme.error),
                                ),
                              ],
                              const SizedBox(height: 6),
                              Wrap(
                                spacing: 8,
                                children: [
                                  OutlinedButton(
                                    onPressed: busy
                                        ? null
                                        : () async {
                                            setState(() {
                                              busy = true;
                                              statusNote = null;
                                            });
                                            final out = await session.testRoomWebhook(
                                              roomId: selectedRoomId,
                                              webhookId: '${w['id']}',
                                            );
                                            if (!ctx.mounted) return;
                                            setState(() {
                                              busy = false;
                                              statusNote = out['delivered'] == true
                                                  ? 'HTTP ${out['status'] ?? 200}'
                                                  : '${out['error'] ?? 'failed'}';
                                            });
                                          },
                                    child: Text(l10n.roomWebhookTestBtn),
                                  ),
                                  TextButton(
                                    onPressed: busy
                                        ? null
                                        : () async {
                                            setState(() {
                                              busy = true;
                                              statusNote = null;
                                            });
                                            await session.deleteRoomWebhook(
                                              roomId: selectedRoomId,
                                              webhookId: '${w['id']}',
                                            );
                                            if (ctx.mounted) setState(() => busy = false);
                                          },
                                    child: Text(l10n.roomWebhookDeleteBtn),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialog).pop(),
              child: Text(l10n.agentKeyCloseBtn),
            ),
          ],
        );
      },
    ),
  );
}

Future<void> _qrDialog(BuildContext context) async {
  final session = SessionScope.of(context, listen: false);
  final challenge = TextEditingController();
  final token = TextEditingController();
  // No synchronous dispose: the pop transition still touches these while
  // the session notify rebuilds. Unmount unregisters; GC collects.
  await showDialog<void>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(context.l10n.settingsQrApprove),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
                controller: challenge,
                decoration: const InputDecoration(
                    labelText: 'QR Challenge ID', isDense: true)),
            const SizedBox(height: 6),
            TextField(
                controller: token,
                decoration: const InputDecoration(
                    labelText: 'QR Token', isDense: true)),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(dialog).pop(),
              child: Text(context.l10n.mvCancel)),
          TextButton(
              onPressed: () {
                Navigator.of(dialog).pop();
                context.go('/qr/scan');
              },
              child: Text(context.l10n.homeScanCamera)),
          FilledButton(
            onPressed: () {
              session.approveDesktopQR(challenge.text, token.text);
              Navigator.of(dialog).pop();
            },
            child: Text(context.l10n.settingsDesktopApproved),
          ),
        ],
      ),
    );
}

Future<void> _confirmDeleteAccount(
    BuildContext context, SessionController session) async {
  final password = TextEditingController();
  final confirm = TextEditingController();
  String reason = '';
  // No synchronous dispose: the pop transition still touches this while
  // the session notify rebuilds. Unmount unregisters; GC collects.
  final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
            builder: (ctx, setState) => AlertDialog(
              title: Text(context.l10n.settingsDeleteConfirm),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(context.l10n.settingsDeleteGrace),
                  const SizedBox(height: 12),
                  TextField(
                    controller: password,
                    obscureText: true,
                    decoration: InputDecoration(
                        labelText: context.l10n.settingsPwConfirm, isDense: true),
                  ),
                  SizedBox(height: 8),
                  TextField(
                    controller: confirm,
                    decoration: InputDecoration(
                        labelText: context.l10n.mvDeleteConfirmAria, isDense: true),
                  ),
                  SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    initialValue: reason.isEmpty ? null : reason,
                    hint: Text(context.l10n.settingsDeleteReason),
                    items: [
                      DropdownMenuItem(value: 'not_using', child: Text(context.l10n.mvDeleteReasonNotUsing)),
                      DropdownMenuItem(value: 'privacy', child: Text(context.l10n.mvDeleteReasonPrivacy)),
                      DropdownMenuItem(value: 'hard_to_use', child: Text(context.l10n.mvDeleteReasonHardToUse)),
                      DropdownMenuItem(value: 'other', child: Text(context.l10n.mvDeleteReasonOther)),
                    ],
                    onChanged: (v) => setState(() => reason = v ?? ''),
                  ),
                ],
              ),
              actions: [
                TextButton(
                    onPressed: () => Navigator.of(ctx).pop(false),
                    child: Text(context.l10n.mvCancel)),
                FilledButton(
                    onPressed: () => Navigator.of(ctx).pop(true),
                    child: Text(context.l10n.settingsScheduleDelete)),
              ],
            ),
          ));
    if (confirmed == true &&
        password.text.isNotEmpty &&
        confirm.text.isNotEmpty) {
      await session.deleteAccount(password.text,
          reason: reason, confirmText: confirm.text);
    }
}

// T1: server language codes get a short native label; unknown codes fall
// back to the upper-cased code so a future engine never renders blank.
String _translateLangLabel(String code, [String locale = 'ko']) {
  final s = stringsFor(locale);
  return {
    'ko': s.settingsLangKo,
    'en': s.settingsLangEn,
    'th': s.settingsLangTh,
    'ja': s.settingsLangJa,
    'zh': s.settingsLangZh,
    'es': s.settingsLangEs,
  }[code] ??
      code.toUpperCase();
}
