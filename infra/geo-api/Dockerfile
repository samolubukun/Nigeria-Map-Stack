FROM python:3.12-slim

WORKDIR /app
RUN pip install --no-cache-dir duckdb && \
    python -c "import duckdb; c = duckdb.connect(); c.execute('INSTALL spatial; INSTALL httpfs;')"

COPY server.py /app/server.py
COPY entrypoint.py /app/entrypoint.py

ENV DATA_DIR=/data
ENV PHOTON_URL=http://maps:4326/photon
ENV PORT=8000

EXPOSE 8000
CMD ["python", "/app/entrypoint.py"]
