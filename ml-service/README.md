# Smart Traffic ML Service

FastAPI service that runs YOLO inference on uploaded JPEG frames and provides a
pure signal-plan endpoint. The default model weights are included; evaluation
outputs are generated only from the provided videos or count CSV.

## Setup and run

Use Python 3.10 or newer. From this directory:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

The default Ultralytics `yolov8n.pt` weights are included at
`models/yolov8n.pt`. To restore them if removed, download them from the official
[Ultralytics assets release](https://github.com/ultralytics/assets/releases/download/v8.3.0/yolov8n.pt).
Alternatively, set `MODEL_PATH` to an existing weights file. The model is
loaded once during application startup.

Copy `.env.example` to `.env` and adjust settings if needed. Run from
`ml-service/`:

```powershell
uvicorn app.main:app --reload
```

The service listens on port `8000`. Set `DEVICE=cpu` for CPU inference, or set
`DEVICE=0` when a CUDA-enabled PyTorch installation and compatible GPU are
available. Half precision is enabled only when CUDA is available.

## Configuration

`MODEL_PATH`, `CONF_THRESHOLD`, `IOU_THRESHOLD`, `IMG_SIZE`, `ALLOWED_ORIGINS`,
and `DEVICE` configure weights, inference, CORS, and execution device. The
default inference floor allows the frontend's confidence setting to filter
detections across its full range.

`VEHICLE_CLASSES` is a comma-separated set of source model class names retained
by the detector. `VEHICLE_CLASS_MAP` is a JSON object mapping alternate
fine-tuned names to one of the API's canonical classes (`car`, `motorcycle`,
`bus`, `truck`). For example, `auto_rickshaw` can map to `car`; unmapped
unknown names are ignored. Matching uses model class names rather than COCO
numeric IDs. `VEHICLE_WEIGHTS` is a JSON object of class-to-PCU weights used
when the signal endpoint receives per-class counts.

## API

`GET /health` reports `status`, model name, and a version derived from the
weights filename and modification date.

`POST /detect` accepts multipart fields `lane` (string) and `frame` (JPEG file).
The response includes the lane, canonical vehicle counts, total, pixel-space
boxes, measured inference duration, and model metadata.

```powershell
curl.exe http://localhost:8000/health
curl.exe -X POST http://localhost:8000/detect `
  -F "lane=North" `
  -F "frame=@frame.jpg;type=image/jpeg"
```

`POST /signal-plan` accepts lane counts and optional cycle settings. Counts may
be integers or per-class objects; weighted objects use `VEHICLE_WEIGHTS`.

```powershell
curl.exe -X POST http://localhost:8000/signal-plan `
  -H "Content-Type: application/json" `
  -d '{"counts":{"north":12,"east":4,"south":0,"west":2},"cycle_time":120,"min_green":10,"max_green":60,"yellow":3}'
```

The response contains `adaptive` and `fixed` green seconds keyed by lane.
Yellow time is reserved before allocating green. If a lane reaches its maximum,
unallocated green is redistributed among lanes with remaining capacity,
weighted by vehicle demand (equally if no eligible lane has demand).

## Frontend connection

The frontend `.env.example` uses `VITE_ML_API_URL=http://localhost:8000`.
Create `.env.local` in the frontend root (the repository root in this checkout)
with that value, then restart Vite. Choose **ML API** in the
app's detector settings. The browser detector remains available as a fallback
when the service is unreachable. CORS origins are controlled by
`ALLOWED_ORIGINS`.

## Tests

```powershell
python -m pytest
```

The API tests use an in-memory JPEG and a fake detector, so they do not need
model weights. Signal logic tests cover weighted demand, zero counts, caps, and
cycle limits.

## Offline evaluation

Count CSV input supports either long columns `time,lane,count` or wide columns
`time,north,east,south,west`. The values represent lane arrivals in each sample
interval and `time` is numeric seconds (timestamps are normalized to the first
sample). Video input requires one clip named for each lane, such as
`north.mp4`, `east.mp4`, `south.mp4`, and `west.mp4`; inference samples those
videos at `--sample-every` seconds. Optional manual-count CSV columns are
`frame,lane,count` or `frame,lane,class,count`; frame numbers identify the
zero-based sampled-frame ordinal within each lane clip. Class labels should use
the detector's canonical names.

```powershell
python scripts/evaluate.py --counts-csv data\lane-counts.csv `
  --ground-truth-csv data\manual-counts.csv --runs 5 --seed 42
python scripts/evaluate.py --videos data\clips --ground-truth-csv data\manual-counts.csv
```

Results and charts are written to `results/`. The CSV contains a header comment
that records the simulator assumptions. Waiting time, queue length, throughput,
count error (when ground truth is supplied), and measured inference speed are
computed from that run's inputs; CSV-only evaluation reports inference metrics
as unavailable. Percentage counting error is calculated over samples with a
positive manual count; undefined metrics are written as `n/a`.

The simulator assumes uniformly timed arrivals within each input interval,
unbounded FIFO queues, one vehicle discharged per green second, and zero
discharge during yellow. A fixed seed makes randomized arrival-time replays
repeatable. It is an explicit simplified comparison model, not an observed
roadside performance claim.

## Fine-tuning and swapping weights

Prepare an Ultralytics dataset YAML and run:

```powershell
python scripts/train.py --data path\to\data.yaml --epochs 100 --imgsz 640 --batch 16
```

The wrapper prints the trained `best.pt` path. Copy it into `models/`, then
change `MODEL_PATH` to that file (for example `models/best.pt`) and restart
the service. No application code changes are needed. Update
`VEHICLE_CLASSES` and `VEHICLE_CLASS_MAP` if the fine-tuned model uses different
class names.

## Docker

Build and run from `ml-service/`:

```powershell
docker build -t smart-traffic-ml .
docker run --rm -p 8000:8000 smart-traffic-ml
```

The image includes the default YOLO weights from `models/`. To use CUDA, install the
matching CUDA-enabled PyTorch wheels for the host/runtime and pass
`-e DEVICE=0` with the required GPU access.

## Re-running a browser session offline

The web app's replay panel can export its detected arrivals as a CSV
(`time,north,east,south,west`, vehicles per interval). That file loads directly with
`--counts-csv`, so a browser session can be re-evaluated with this service's simulator as an
independent check. See [../docs/EVALUATION.md](../docs/EVALUATION.md).
