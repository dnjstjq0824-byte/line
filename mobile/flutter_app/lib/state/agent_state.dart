// GCP remote dev (docs/GCP_LUNO_HERMES_BLUEPRINT.md): project bots and VM
// status from GET /api/v1/agent/status, the engine chip per room and
// the @mentions picked from the popup. Accounts not on the allowlist get
// enabled=false, so no agent UI ever shows for them. The periodic refresh is
// owned by the open chat room (cancelled on dispose), not by this singleton.
import 'package:flutter/foundation.dart';

import '../api/client.dart';

const agentClis = ['claude', 'gemini', 'codex', 'muse'];

class AgentState extends ChangeNotifier {
  AgentState._();
  static final AgentState instance = AgentState._();

  bool enabled = false;
  List<Map<String, dynamic>> projects = [];
  List<Map<String, dynamic>> hosts = [];
  final Map<String, String> _engine = {};
  final Map<String, List<String>> _picked = {};
  Api? _api;

  /// Binds the API client and loads once; callers poll with refresh().
  void start(Api api) {
    _api = api;
    refresh();
  }

  Future<void> refresh() async {
    final api = _api;
    if (api == null) return;
    try {
      final s = await api.call('/api/v1/agent/status');
      projects = [for (final p in (s['projects'] as List? ?? [])) if (p is Map) Map<String, dynamic>.from(p)];
      hosts = [for (final h in (s['hosts'] as List? ?? [])) if (h is Map) Map<String, dynamic>.from(h)];
      enabled = s['enabled'] == true && projects.isNotEmpty;
      notifyListeners();
    } catch (_) {/* keep the last state; the badge ages to offline */}
  }

  Map<String, dynamic>? projectByBot(String id) {
    for (final p in projects) {
      if (p['bot_id'] == id) return p;
    }
    return null;
  }

  bool isProjectBot(String id) => projectByBot(id) != null;
  List<Map<String, dynamic>> roomProjects(List<String> memberIds) =>
      projects.where((p) => memberIds.contains(p['bot_id'])).toList();

  /// Chips to show: auto + the CLIs the VM uses (a CLI it does not use reports OFF).
  List<String> get activeEngines => ['auto', ...health.active];

  String engineFor(String room) {
    final e = _engine[room] ?? 'auto';
    return activeEngines.contains(e) ? e : 'auto';
  }
  void setEngine(String room, String engine) {
    _engine[room] = engine;
    notifyListeners();
  }

  void pickMention(String room, String botId) {
    final list = _picked[room] ?? [];
    if (!list.contains(botId)) _picked[room] = [...list, botId];
  }

  /// Picked mentions still written as @handle in the body, in pick order.
  List<String> takeMentions(String room, String body) {
    final list = _picked.remove(room) ?? [];
    return list.where((id) {
      final p = projectByBot(id);
      return p != null && body.contains('@${p['handle']}');
    }).toList();
  }

  /// 'ok' | 'reauth' | 'offline' with the health map of the live host. CLIs
  /// reported OFF are not used on the VM: not counted, no row, no chip.
  ({String level, int ok, int total, List<String> active, int paid, Map<String, dynamic> health, Map<String, dynamic>? host}) get health {
    Map<String, dynamic>? host;
    for (final h in hosts) {
      if (h['online'] == true) host = h;
    }
    host ??= hosts.isNotEmpty ? hosts.first : null;
    final health = host != null && host['health'] is Map ? Map<String, dynamic>.from(host['health'] as Map) : <String, dynamic>{};
    final active = agentClis.where((c) => health[c] != 'OFF').toList();
    final ok = active.where((c) => health[c] == 'OAUTH_OK').length;
    final paid = (health['paid_keys'] is num) ? (health['paid_keys'] as num).toInt() : -1;
    final level = host == null || host['online'] != true
        ? 'offline'
        : (active.isNotEmpty && ok == active.length && paid == 0 ? 'ok' : 'reauth');
    return (level: level, ok: ok, total: active.length, active: active, paid: paid, health: health, host: host);
  }

  Future<void> press(String room, String messageId, String action) async {
    final api = _api;
    if (api == null) return;
    await api.call('/api/v1/conversations/$room/agent-actions',
        method: 'POST', data: {'message_id': messageId, 'action': action});
  }
}
