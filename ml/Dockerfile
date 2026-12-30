FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN test -f models/active_model.joblib && \
    test -f models/model_meta.json && \
    test -f models/metrics.json

EXPOSE 10000
CMD ["sh", "-c", "uvicorn serve:app --host 0.0.0.0 --port ${PORT:-10000}"]
