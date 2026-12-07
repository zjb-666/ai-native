# Kubernetes（后期）

与 Compose 同构：api / gateway / worker-* / postgres / redis / nats / minio / nginx。

先用 Compose 验收，再执行 Helm chart（后续补充 `Chart.yaml`）。多租户通过 `MULTI_TENANT=true` ConfigMap 打开。
