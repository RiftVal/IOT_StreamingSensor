import express from "express";
import mqtt from "mqtt";
import mysql from "mysql2";
import dotenv from "dotenv";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
app.use(express.json());
app.use(cors());

// === Setup path untuk frontend ===
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "public")));

// === Koneksi ke MySQL ===
const db = mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});

db.connect((err) => {
  if (err) console.error("❌ Gagal konek MySQL:", err);
  else console.log("✅ MySQL terkoneksi!");
});

// === Koneksi ke MQTT Broker ===
const mqttClient = mqtt.connect(process.env.MQTT_BROKER);

mqttClient.on("connect", () => {
  console.log("✅ Terhubung ke MQTT Broker");
  mqttClient.subscribe(process.env.MQTT_TOPIC, (err) => {
    if (!err) console.log(`📡 Subscribed ke topic: ${process.env.MQTT_TOPIC}`);
  });
});

// === Terima data dari MQTT ===
mqttClient.on("message", (topic, message) => {
  try {
    const data = JSON.parse(message.toString());
    console.log("📥 Data diterima:", data);

    const { suhu, humidity, lux } = data;
    const sql =
      "INSERT INTO data_sensor (suhu, humidity, lux, timestamp) VALUES (?, ?, ?, NOW())";
    db.query(sql, [suhu, humidity, lux], (err) => {
      if (err) console.error("❌ Gagal simpan data:", err);
      else console.log("💾 Data tersimpan ke MySQL");
    });
  } catch (err) {
    console.error("❌ Gagal parsing data MQTT:", err);
  }
});

// === API: Ambil data sensor terakhir ===
app.get("/api/sensor", (req, res) => {
  const sql = "SELECT * FROM data_sensor ORDER BY timestamp DESC LIMIT 20";
  db.query(sql, (err, results) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(results);
  });
});

// === API: Statistik data ===
app.get("/api/statistik", (req, res) => {
  const sql = `
    SELECT 
      MAX(suhu) AS suhumax,
      MIN(suhu) AS suhumin,
      ROUND(AVG(suhu), 2) AS suhurata
    FROM data_sensor
  `;

  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    const { suhumax, suhumin, suhurata } = result[0];

    const sqlMax = `SELECT id, suhu, humidity AS humid, lux AS kecerahan, timestamp 
                    FROM data_sensor WHERE suhu = ?`;
    db.query(sqlMax, [suhumax], (err2, maxData) => {
      if (err2) return res.status(500).json({ error: err2.message });

      const month_year_max = maxData.map((d) => {
        const date = new Date(d.timestamp);
        const month = date.getMonth() + 1;
        const year = date.getFullYear();
        return { month_year: `${month}-${year}` };
      });

      const hasil = {
        suhumax,
        suhumin,
        suhurata,
        nilai_suhu_max_humid_max: maxData,
        month_year_max,
      };

      res.json(hasil);
    });
  });
});

// === API: Kontrol Pompa ===
app.post("/api/pompa", (req, res) => {
  const { status } = req.body;
  if (!status || !["ON", "OFF"].includes(status.toUpperCase())) {
    return res.status(400).json({ error: "Status harus ON atau OFF" });
  }

  mqttClient.publish("esp32/pompa", status.toUpperCase());
  console.log(`📤 Perintah pompa dikirim: ${status}`);
  res.json({ message: `Pompa dikirim: ${status}` });
});

// === Jalankan server ===
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server berjalan di port ${PORT}`));
