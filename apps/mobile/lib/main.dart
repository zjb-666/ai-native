import 'package:flutter/material.dart';

import 'api.dart';

void main() {
  runApp(const NativeOfficeApp());
}

class NativeOfficeApp extends StatelessWidget {
  const NativeOfficeApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'NativeOffice',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF0F6B5C)),
        useMaterial3: true,
      ),
      home: const RootGate(),
    );
  }
}

class RootGate extends StatefulWidget {
  const RootGate({super.key});

  @override
  State<RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<RootGate> {
  late Future<ApiClient> _clientFuture;

  @override
  void initState() {
    super.initState();
    _clientFuture = ApiClient.fromPrefs();
  }

  void _onLoggedIn() {
    setState(() {
      _clientFuture = ApiClient.fromPrefs();
    });
  }

  void _onLoggedOut() {
    setState(() {
      _clientFuture = ApiClient.fromPrefs();
    });
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<ApiClient>(
      future: _clientFuture,
      builder: (context, snap) {
        if (!snap.hasData) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        final client = snap.data!;
        if (client.token == null) {
          return LoginPage(client: client, onSuccess: _onLoggedIn);
        }
        return HomeShell(client: client, onLogout: _onLoggedOut);
      },
    );
  }
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key, required this.client, required this.onSuccess});

  final ApiClient client;
  final VoidCallback onSuccess;

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.client.login(_email.text.trim(), _password.text);
      widget.onSuccess();
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Spacer(),
              const Text(
                'NativeOffice',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 28, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                'API: ${widget.client.baseUrl}',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 32),
              TextField(
                controller: _email,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(labelText: '邮箱', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _password,
                obscureText: true,
                decoration: const InputDecoration(labelText: '密码', border: OutlineInputBorder()),
                onSubmitted: (_) => _busy ? null : _submit(),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : _submit,
                child: _busy
                    ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Text('登录'),
              ),
              const Spacer(flex: 2),
            ],
          ),
        ),
      ),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key, required this.client, required this.onLogout});

  final ApiClient client;
  final VoidCallback onLogout;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final pages = [
      MessagesPage(client: widget.client),
      ContactsPage(client: widget.client),
      ApprovalsPage(client: widget.client),
      SpacesPage(client: widget.client),
      MePage(client: widget.client, onLogout: widget.onLogout),
    ];

    return Scaffold(
      appBar: AppBar(title: const Text('NativeOffice')),
      body: IndexedStack(index: _index, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() => _index = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.chat_bubble_outline), label: '消息'),
          NavigationDestination(icon: Icon(Icons.smart_toy_outlined), label: '通讯录'),
          NavigationDestination(icon: Icon(Icons.fact_check_outlined), label: '审批'),
          NavigationDestination(icon: Icon(Icons.workspaces_outlined), label: '空间'),
          NavigationDestination(icon: Icon(Icons.person_outline), label: '我的'),
        ],
      ),
    );
  }
}

class MessagesPage extends StatefulWidget {
  const MessagesPage({super.key, required this.client});
  final ApiClient client;

  @override
  State<MessagesPage> createState() => _MessagesPageState();
}

class _MessagesPageState extends State<MessagesPage> {
  List<dynamic> _conversations = [];
  bool _loadingList = true;
  String? _selectedId;
  List<dynamic> _messages = [];
  bool _loadingMessages = false;
  final _composer = TextEditingController();

  @override
  void initState() {
    super.initState();
    _loadConversations();
  }

  Future<void> _loadConversations() async {
    setState(() => _loadingList = true);
    try {
      final list = await widget.client.listConversations();
      if (!mounted) return;
      setState(() {
        _conversations = list;
        _loadingList = false;
        if (_selectedId == null && list.isNotEmpty) {
          _selectedId = list.first['id'] as String?;
          _loadMessages(_selectedId!);
        }
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _loadingList = false);
        _showError(e.message);
      }
    }
  }

  Future<void> _loadMessages(String id) async {
    setState(() {
      _selectedId = id;
      _loadingMessages = true;
    });
    try {
      final msgs = await widget.client.listMessages(id);
      if (!mounted) return;
      setState(() {
        _messages = msgs.reversed.toList();
        _loadingMessages = false;
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _loadingMessages = false);
        _showError(e.message);
      }
    }
  }

  Future<void> _send() async {
    final text = _composer.text.trim();
    final id = _selectedId;
    if (text.isEmpty || id == null) return;
    _composer.clear();
    try {
      await widget.client.sendMessage(id, text);
      await _loadMessages(id);
    } on ApiException catch (e) {
      _showError(e.message);
    }
  }

  void _showError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    if (_loadingList) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_conversations.isEmpty) {
      return const Center(child: Text('暂无会话'));
    }

    return Row(
      children: [
        SizedBox(
          width: 140,
          child: ListView.builder(
            itemCount: _conversations.length,
            itemBuilder: (_, i) {
              final c = _conversations[i] as Map<String, dynamic>;
              final id = c['id'] as String;
              final title = (c['title'] as String?)?.trim();
              final label = title != null && title.isNotEmpty ? title : '${c['type']} · ${id.substring(0, 8)}';
              return ListTile(
                selected: _selectedId == id,
                title: Text(label, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13)),
                onTap: () => _loadMessages(id),
              );
            },
          ),
        ),
        const VerticalDivider(width: 1),
        Expanded(
          child: Column(
            children: [
              Expanded(
                child: _loadingMessages
                    ? const Center(child: CircularProgressIndicator())
                    : ListView.builder(
                        padding: const EdgeInsets.all(12),
                        itemCount: _messages.length,
                        itemBuilder: (_, i) {
                          final m = _messages[i] as Map<String, dynamic>;
                          return Align(
                            alignment: Alignment.centerLeft,
                            child: Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: Padding(
                                padding: const EdgeInsets.all(10),
                                child: Text('${m['text'] ?? ''}'),
                              ),
                            ),
                          );
                        },
                      ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _composer,
                        decoration: const InputDecoration(
                          hintText: '发送消息…',
                          border: OutlineInputBorder(),
                          isDense: true,
                        ),
                        onSubmitted: (_) => _send(),
                      ),
                    ),
                    IconButton(onPressed: _send, icon: const Icon(Icons.send)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class ContactsPage extends StatefulWidget {
  const ContactsPage({super.key, required this.client});
  final ApiClient client;

  @override
  State<ContactsPage> createState() => _ContactsPageState();
}

class _ContactsPageState extends State<ContactsPage> {
  List<dynamic> _agents = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final list = await widget.client.listAgents();
      if (mounted) setState(() => _agents = list);
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_agents.isEmpty) {
      return const Center(child: Text('暂无 Agent'));
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        itemCount: _agents.length,
        itemBuilder: (_, i) {
          final a = _agents[i] as Map<String, dynamic>;
          final online = a['online'] == true;
          return ListTile(
            leading: CircleAvatar(
              backgroundColor: online ? Colors.green : Colors.grey,
              child: const Icon(Icons.smart_toy, color: Colors.white, size: 20),
            ),
            title: Text('${a['name']}'),
            subtitle: Text('${a['type']} · ${a['kind'] ?? ''} · ${online ? '在线' : '离线'}'),
            trailing: a['totalTokens'] != null ? Text('${a['totalTokens']} tok') : null,
          );
        },
      ),
    );
  }
}

class ApprovalsPage extends StatefulWidget {
  const ApprovalsPage({super.key, required this.client});
  final ApiClient client;

  @override
  State<ApprovalsPage> createState() => _ApprovalsPageState();
}

class _ApprovalsPageState extends State<ApprovalsPage> {
  List<dynamic> _items = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final list = await widget.client.listApprovals();
      if (mounted) setState(() => _items = list);
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _decide(Map<String, dynamic> a, String decision) async {
    final isL3 = a['riskLevel'] == 'L3' && decision == 'approved';
    if (isL3) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('L3 高风险确认'),
          content: const Text('该操作属于 L3 风险，确认批准？'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('确认批准')),
          ],
        ),
      );
      if (ok != true) return;
    }
    try {
      await widget.client.decideApproval(
        a['id'] as String,
        decision: decision,
        confirmL3: isL3,
      );
      await _load();
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_items.isEmpty) {
      return RefreshIndicator(
        onRefresh: _load,
        child: ListView(children: const [SizedBox(height: 200), Center(child: Text('暂无待审批'))]),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        itemCount: _items.length,
        itemBuilder: (_, i) {
          final a = _items[i] as Map<String, dynamic>;
          return Card(
            margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${a['actionSummary']}', style: const TextStyle(fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text('${a['riskLevel']} · ${a['impact']}'),
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      TextButton(onPressed: () => _decide(a, 'rejected'), child: const Text('拒绝')),
                      const SizedBox(width: 8),
                      FilledButton(onPressed: () => _decide(a, 'approved'), child: const Text('批准')),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

class SpacesPage extends StatefulWidget {
  const SpacesPage({super.key, required this.client});
  final ApiClient client;

  @override
  State<SpacesPage> createState() => _SpacesPageState();
}

class _SpacesPageState extends State<SpacesPage> {
  List<dynamic> _spaces = [];
  String? _selectedSpaceId;
  List<dynamic> _tasks = [];
  bool _loadingSpaces = true;
  bool _loadingTasks = false;

  @override
  void initState() {
    super.initState();
    _loadSpaces();
  }

  Future<void> _loadSpaces() async {
    setState(() => _loadingSpaces = true);
    try {
      final list = await widget.client.listSpaces();
      if (!mounted) return;
      setState(() {
        _spaces = list;
        _loadingSpaces = false;
        if (_selectedSpaceId == null && list.isNotEmpty) {
          _selectSpace(list.first['id'] as String);
        }
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _loadingSpaces = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _selectSpace(String id) async {
    setState(() {
      _selectedSpaceId = id;
      _loadingTasks = true;
    });
    try {
      final tasks = await widget.client.listSpaceTasks(id);
      if (mounted) setState(() => _tasks = tasks);
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    } finally {
      if (mounted) setState(() => _loadingTasks = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loadingSpaces) return const Center(child: CircularProgressIndicator());
    if (_spaces.isEmpty) return const Center(child: Text('暂无空间'));

    return Row(
      children: [
        SizedBox(
          width: 140,
          child: RefreshIndicator(
            onRefresh: _loadSpaces,
            child: ListView.builder(
              itemCount: _spaces.length,
              itemBuilder: (_, i) {
                final s = _spaces[i] as Map<String, dynamic>;
                final id = s['id'] as String;
                return ListTile(
                  selected: _selectedSpaceId == id,
                  title: Text('${s['name']}', style: const TextStyle(fontSize: 13)),
                  onTap: () => _selectSpace(id),
                );
              },
            ),
          ),
        ),
        const VerticalDivider(width: 1),
        Expanded(
          child: _loadingTasks
              ? const Center(child: CircularProgressIndicator())
              : _tasks.isEmpty
                  ? const Center(child: Text('该空间暂无任务'))
                  : ListView.builder(
                      itemCount: _tasks.length,
                      itemBuilder: (_, i) {
                        final t = _tasks[i] as Map<String, dynamic>;
                        return ListTile(
                          title: Text('${t['title']}'),
                          subtitle: Text('状态: ${t['status']}'),
                        );
                      },
                    ),
        ),
      ],
    );
  }
}

class MePage extends StatefulWidget {
  const MePage({super.key, required this.client, required this.onLogout});

  final ApiClient client;
  final VoidCallback onLogout;

  @override
  State<MePage> createState() => _MePageState();
}

class _MePageState extends State<MePage> {
  Map<String, dynamic>? _profile;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final me = await widget.client.me();
      if (mounted) setState(() => _profile = me);
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _logout() async {
    await widget.client.logout();
    widget.onLogout();
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    final p = _profile;
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CircleAvatar(
            radius: 36,
            child: Text(
              (p?['displayName'] as String?)?.characters.firstOrNull?.toUpperCase() ?? '?',
              style: const TextStyle(fontSize: 28),
            ),
          ),
          const SizedBox(height: 16),
          Text(p?['displayName']?.toString() ?? '—', style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 4),
          Text(p?['email']?.toString() ?? '—'),
          const SizedBox(height: 8),
          Text('Tenant: ${p?['tenantId'] ?? '—'}', style: Theme.of(context).textTheme.bodySmall),
          Text('API: ${widget.client.baseUrl}', style: Theme.of(context).textTheme.bodySmall),
          const Spacer(),
          OutlinedButton.icon(
            onPressed: _logout,
            icon: const Icon(Icons.logout),
            label: const Text('退出登录'),
          ),
        ],
      ),
    );
  }
}