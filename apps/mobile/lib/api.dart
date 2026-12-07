import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const String kApiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'http://10.0.2.2:8080',
);

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode});
  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({required this.baseUrl, String? token}) : _token = token;

  final String baseUrl;
  String? _token;

  String? get token => _token;

  static Future<ApiClient> fromPrefs({String baseUrl = kApiBase}) async {
    final prefs = await SharedPreferences.getInstance();
    return ApiClient(baseUrl: baseUrl, token: prefs.getString('token'));
  }

  Map<String, String> _headers({bool jsonBody = false}) {
    return {
      if (jsonBody) 'content-type': 'application/json',
      if (_token != null) 'authorization': 'Bearer $_token',
    };
  }

  Future<void> persistToken(String accessToken) async {
    _token = accessToken;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('token', accessToken);
  }

  Future<void> logout() async {
    _token = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('token');
  }

  Future<dynamic> _decode(http.Response res) async {
    if (res.statusCode >= 400) {
      throw ApiException(res.body.isNotEmpty ? res.body : 'HTTP ${res.statusCode}', statusCode: res.statusCode);
    }
    if (res.body.isEmpty) return null;
    return jsonDecode(res.body);
  }

  Future<Map<String, dynamic>> login(String email, String password) async {
    final res = await http.post(
      Uri.parse('$baseUrl/api/v1/auth/login'),
      headers: _headers(jsonBody: true),
      body: jsonEncode({'email': email, 'password': password}),
    );
    final data = await _decode(res) as Map<String, dynamic>;
    await persistToken(data['accessToken'] as String);
    return data;
  }

  Future<Map<String, dynamic>?> me() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/me'),
      headers: _headers(),
    );
    return await _decode(res) as Map<String, dynamic>?;
  }

  Future<List<dynamic>> listConversations() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/conversations'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }

  Future<List<dynamic>> listMessages(String conversationId) async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/conversations/$conversationId/messages'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }

  Future<void> sendMessage(String conversationId, String text) async {
    final clientMsgId = 'm_${DateTime.now().microsecondsSinceEpoch}';
    final res = await http.post(
      Uri.parse('$baseUrl/api/v1/conversations/$conversationId/messages'),
      headers: _headers(jsonBody: true),
      body: jsonEncode({'text': text, 'clientMsgId': clientMsgId}),
    );
    await _decode(res);
  }

  Future<List<dynamic>> listAgents() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/agents'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }

  Future<List<dynamic>> listApprovals({String status = 'pending'}) async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/approvals?status=$status'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }

  Future<void> decideApproval(
    String id, {
    required String decision,
    bool confirmL3 = false,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/api/v1/approvals/$id/decide'),
      headers: _headers(jsonBody: true),
      body: jsonEncode({'decision': decision, if (confirmL3) 'confirmL3': true}),
    );
    await _decode(res);
  }

  Future<List<dynamic>> listSpaces() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/spaces'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }

  Future<List<dynamic>> listSpaceTasks(String spaceId) async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/v1/spaces/$spaceId/tasks'),
      headers: _headers(),
    );
    final data = await _decode(res);
    return data is List ? data : const [];
  }
}