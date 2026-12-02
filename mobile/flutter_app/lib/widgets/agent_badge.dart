// Header traffic-light badge (blueprint 3-3): 🟢 OK n/4, 🔴 re-login, ⚪ VM
// offline. Tap opens a sheet with VM CPU/RAM/disk, the four CLI logins and
// the paid-API-key audit (0 expected).
import 'package:flutter/material.dart';

import '../design/v3.dart';
import '../state/agent_state.dart';
import '../util/app_l10n.dart';

const _cliName = {'claude': 'Claude', 'gemini': 'Gemini', 'codex': 'Codex', 'muse': 'Muse'};

class AgentStatusBadge extends StatelessWidget {
  const AgentStatusBadge({super.key});

  @override
  Widget build(BuildContext context) {
    final agent = AgentState.instance;
    return ListenableBuilder(
      listenable: agent,
      builder: (context, _) {
        final l = context.l10n;
        final h = agent.health;
        final dot = h.level == 'ok' ? '🟢' : h.level == 'reauth' ? '🔴' : '⚪';
        final text = h.level == 'ok' ? l.agentBadgeOk('${h.ok}', '${h.total}') : h.level == 'reauth' ? l.agentBadgeReauth : l.agentBadgeOffline;
        return TextButton(
          key: const ValueKey('agent-badge'),
          style: TextButton.styleFrom(minimumSize: const Size(0, 32), padding: const EdgeInsets.symmetric(horizontal: 8)),
          onPressed: () { agent.refresh(); _sheet(context); },
          child: Text('$dot $text', style: TextStyle(fontSize: HarborType.small, color: h.level == 'reauth' ? Colors.red : null)),
        );
      },
    );
  }

  void _sheet(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheet) => ListenableBuilder(
        listenable: AgentState.instance,
        builder: (sheet, _) {
          final l = sheet.l10n;
          final h = AgentState.instance.health;
          String cli(String c) => h.health[c] == 'OAUTH_OK' ? '🟢 ${l.agentLoggedIn}' : h.health[c] == 'FAIL' ? '🔴 ${l.agentBadgeReauth}' : '⚪ ${l.agentUnchecked}';
          Widget row(String k, String v, {bool bad = false}) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(children: [
                  SizedBox(width: 120, child: Text(k, style: const TextStyle(color: Colors.grey))),
                  Expanded(child: Text(v, style: TextStyle(color: bad ? Colors.red : null, fontWeight: bad ? FontWeight.w700 : null))),
                ]),
              );
          final seen = DateTime.tryParse('${h.host?['last_seen_at'] ?? ''}')?.toLocal();
          return SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.agentStatusTitle, style: Theme.of(sheet).textTheme.titleMedium),
                const SizedBox(height: 8),
                row('VM', '${h.host?['online'] == true ? '🟢' : '⚪'} ${seen ?? '—'}'),
                row('CPU', '${h.health['cpu'] ?? '—'}%'),
                row(l.agentMem, '${h.health['mem_mb'] ?? '—'} MB'),
                row(l.agentDisk, '${h.health['disk'] ?? '—'}'),
                for (final c in h.active) row(_cliName[c]!, cli(c)),
                row(l.agentHermes, h.health['hermes'] == 'INSTALLED' ? l.agentInstalled : l.agentMissing),
                row(l.agentPaidKeys, h.paid < 0 ? l.agentUnchecked : l.agentPaidKeysCount('${h.paid}'), bad: h.paid > 0),
                row(l.agentQueue, '${h.host?['queue'] ?? 0}'),
                if (h.level == 'reauth') Padding(padding: const EdgeInsets.only(top: 8), child: Text(l.agentReauthHelp, style: const TextStyle(fontSize: HarborType.small))),
                Text(l.agentLastCheck('${h.health['at'] ?? l.agentUnchecked}'), style: const TextStyle(fontSize: HarborType.small, color: Colors.grey)),
              ]),
            ),
          );
        },
      ),
    );
  }
}
