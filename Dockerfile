# The rating site in a container (see README.md, "Running it with Docker"): server.py with key.json and static/, run by
# an unprivileged user. The ratings are written in /data, a volume, so that they outlive the container.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
RUN useradd --system --no-create-home rating && mkdir /data && chown rating /data

WORKDIR /app
COPY server.py key.json ./
COPY static ./static

USER rating
VOLUME /data
EXPOSE 8000
CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8000", "--ratings", "/data/ratings.csv"]
