# NativeOffice Mobile (Flutter)

Multi-tab client for Android / iOS against the NativeOffice API.

## Prerequisites

- [Flutter SDK](https://docs.flutter.dev/get-started/install) 3.3+
- A running API (default dev: `http://localhost:8080`)

If this folder has no `android/` or `ios/` platform dirs yet, generate them once:

```bash
cd apps/mobile
flutter create . --project-name nativeoffice_mobile
```

## Configure API base URL

| Platform | Typical `API_BASE` |
|----------|-------------------|
| Android emulator | `http://10.0.2.2:8080` (default) |
| iOS simulator | `http://127.0.0.1:8080` |
| Physical device | `http://<LAN-IP>:8080` |

```bash
flutter run --dart-define=API_BASE=http://10.0.2.2:8080
```

## Run

```bash
cd apps/mobile
flutter pub get
flutter run --dart-define=API_BASE=http://10.0.2.2:8080
```

## Screens

- **Login** — email/password, token stored in `shared_preferences`
- **Messages** — conversation list + send chat
- **Contacts** — agents list
- **Approvals** — pending items, approve / reject
- **Spaces** — spaces list + tasks per space
- **Me** — profile from `/api/v1/me`, logout