// GCP remote dev UI (blueprint 3-2, 3-3): engine chips + @ popup above the
// composer, inline buttons under project-bot bubbles, header status badge.
import 'package:flutter/material.dart';

import '../design/v3.dart';
import '../state/agent_state.dart';
import '../util/app_l10n.dart';

const _engineName = {'claude': 'Claude', 'gemini': 'Gemini', 'codex': 'Codex', 'muse': 'Muse'};

class AgentComposerBar extends StatelessWidget {
  final String conversationId;
  final List<String> memberIds;
  final TextEditingController controller;
  const AgentComposerBar({super.key, required this.conversationId, required this.memberIds, required this.controller});

  @override
  Widget build(BuildContext context) {
    final agent = AgentState.instance;
    return ListenableBuilder(
      listenable: Listenable.merge([agent, controller]),
      builder: (context, _) {
        final bots = agent.roomProjects(memberIds);
        if (!agent.enabled || bots.isEmpty) return const SizedBox.shrink();
        final m = RegExp(r'(^|\s)@([\w.]*)$').firstMatch(controller.text);
        final q = m?.group(2)?.toLowerCase();
        final matches = q == null
            ? const <Map<String, dynamic>>[]
            : bots.where((b) => '${b['handle']}'.contains(q) || '${b['display_name']}'.toLowerCase().contains(q)).toList();
        final current = agent.engineFor(conversationId);
        return Column(mainAxisSize: MainAxisSize.min, children: [
          if (matches.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
              child: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: Text(context.l10n.agentMentionHint,
                      style: const TextStyle(fontSize: HarborType.micro))),
            ),
          for (final b in matches)
            ListTile(
              key: ValueKey('mention-${b['handle']}'),
              dense: true,
              leading: const Icon(Icons.alternate_email, size: 18),
              title: Text('@${b['handle']}'),
              subtitle: Text('${b['display_name']}'),
              onTap: () {
                agent.pickMention(conversationId, '${b['bot_id']}');
                final next = controller.text.replaceFirst(RegExp(r'@[\w.]*$'), '@${b['handle']} ');
                controller.value = TextEditingValue(text: next, selection: TextSelection.collapsed(offset: next.length));
              },
            ),
          Semantics(
            label: context.l10n.agentEngineLabel,
            child: SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              children: [
                for (final e in agent.activeEngines)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 6),
                    child: ChoiceChip(
                      key: ValueKey('engine-$e'),
                      label: Text(e == 'auto' ? context.l10n.agentEngineAuto : _engineName[e]!),
                      selected: current == e,
                      onSelected: (_) => agent.setEngine(conversationId, e),
                    ),
                  ),
              ],
            ),
          ),
          ),
        ]);
      },
    );
  }
}

class AgentActionsRow extends StatefulWidget {
  final String conversationId;
  final String messageId;
  final List<String> actions;
  const AgentActionsRow({super.key, required this.conversationId, required this.messageId, required this.actions});

  @override
  State<AgentActionsRow> createState() => _AgentActionsRowState();
}

class _AgentActionsRowState extends State<AgentActionsRow> {
  String _busy = '';
  String _note = '';

  Future<void> _press(String action) async {
    setState(() { _busy = action; _note = ''; });
    try {
      await AgentState.instance.press(widget.conversationId, widget.messageId, action);
      if (mounted) setState(() => _note = context.l10n.agentActionSent);
    } catch (e) {
      if (mounted) setState(() => _note = '$e');
    } finally {
      if (mounted) setState(() => _busy = '');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final label = {'stop': l.agentStop, 'diff': l.agentDiff, 'sync': l.agentSync};
    final shown = widget.actions.where(label.containsKey).toList();
    if (shown.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
        for (final a in shown)
          OutlinedButton(
            key: ValueKey('agent-action-$a'),
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 36), foregroundColor: a == 'stop' ? Colors.red : null),
            onPressed: _busy.isEmpty ? () => _press(a) : null,
            child: Text(label[a]!),
          ),
        if (_note.isNotEmpty) Text(_note, style: const TextStyle(fontSize: HarborType.micro)),
      ]),
    );
  }
}
