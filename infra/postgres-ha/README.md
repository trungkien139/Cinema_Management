# PostgreSQL chuyển primary trong môi trường kiểm thử

Cụm riêng gồm PostgreSQL 16/Patroni 4.1.5, ba etcd tạo DCS quorum và HAProxy chọn node có `/primary` trả 200. Không thay database dev. Tất cả mật khẩu ở profile này là fixture công khai. API quản trị chỉ bind loopback, nội mạng chưa TLS; không triển khai nguyên cấu hình ra Internet.

```sh
docker compose -p cinema-ha -f infra/postgres-ha/compose.yml up -d --build
node backend/scripts/verify-postgres-ha.js docs/verification/phase4/rerun
```

Harness chỉ dừng/pause node thuộc `cinema-ha`, phục hồi node trong finally, không xóa volume. Nhận ACK được ghi tại host `acknowledged.jsonl`; sau promote tra tập ID qua endpoint 26432. `async` pause replica để tạo lag nhưng vẫn có thể nhận WAL đã đệm trước promote: không thấy mất dữ liệu trong lần thử không đồng nghĩa RPO=0. Harness hiện ghi 30 ID khởi tạo, tiếp tục writer mỗi 20 ms xuyên hard-stop/promote/rejoin; journal ACK nằm ở host, pending ID được dùng lại sau lỗi. Tập ACK so sánh chốt trước promote. Có hai lượt lặp mỗi chế độ ở continuous1/continuous2; chưa phải benchmark dài hạn. Kết quả ghi cả RTO ACK đầu được quan sát sau promote và RTO bảo thủ đến ghi sau node cũ rejoin. Bản repeat2 giữ lại lỗi do dừng primary trước khi DCS xác nhận synchronous standby; harness hiện chờ cả PostgreSQL và khóa `/sync` của Patroni.

Synchronous strict từ chối trả ACK khi thiếu standby. Timeout/cancel lúc COMMIT vẫn có thể đã ghi tại primary: phải dùng định danh nghiệp vụ để tra cứu, không suy ra rollback từ timeout. Ứng dụng không tự replay toàn transaction hoặc lệnh hoàn tiền. Pool idle connection lỗi được thu hồi; mất advisory session trả kết quả cần reconcile. Booking tra lại ID trước bù trừ các hold khi ACK của INSERT bị mất.

Ứng dụng có thể chạy qua endpoint này bằng overlay `application.override.yml`, sau khi tạo database `cinema_ha` bằng `node backend/scripts/create-ha-fixture-db.js` qua endpoint fixture. Dùng profile proxy và env fixture; overlay không bật PostgreSQL cũ. `node backend/scripts/verify-ha-application.js` kiểm tra booking ACK trước failover, replay cùng key, tạo booking mới và container ứng dụng không restart. Không chạy cùng lúc harness database vì cùng thao tác primary.

```sh
node backend/scripts/create-ha-fixture-db.js
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 \
  -f infra/proxy/compose.yml -f infra/postgres-ha/application.override.yml up -d --build
node backend/scripts/verify-ha-application.js
# Chỉ stop sau nghiệm thu, giữ toàn bộ volume
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 \
  -f infra/proxy/compose.yml -f infra/postgres-ha/application.override.yml stop
docker compose -p cinema-ha -f infra/postgres-ha/compose.yml stop
```

Phạm vi: một Docker host; không chứng minh lỗi laptop, mạng nhiều vùng hoặc mất đĩa. HAProxy, Redis, Kafka vẫn đơn lẻ. Khi mất quorum DCS, ưu tiên ngăn split-brain; chưa nghiệm thu partition/quorum loss hay fencing bằng watchdog phần cứng. Cần backup/PITR, TLS, quản lý secret, phân bố failure domain và test dài hạn trước production. Tham khảo: [Patroni replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html), [PostgreSQL 16 standby](https://www.postgresql.org/docs/16/warm-standby.html).
