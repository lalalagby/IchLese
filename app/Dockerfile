FROM node:24.14.0-bookworm@sha256:5a593d74b632d1c6f816457477b6819760e13624455d587eef0fa418c8d0777b
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv && python3 -m venv /workspace/il_env
COPY app/converter/requirements.txt /workspace/converter-requirements.txt
RUN /workspace/il_env/bin/python -m pip install --no-cache-dir -r /workspace/converter-requirements.txt
ENV PYTHON=/workspace/il_env/bin/python
WORKDIR /workspace/app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
ENV npm_package_config_node_gyp_nodedir=/usr/local
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund && node --input-type=module -e "await import('rolldown')"
COPY app/ /workspace/app/
# Keep only the checked fixture bytes; PDF and ZIP encoders can differ across platforms.
RUN --mount=type=bind,target=/inputs set -eu; cd /inputs; \
    sha256sum -c prototype/synthetic-fixtures.sha256; \
    while read -r digest file; do cp --parents -- "$file" /workspace/; done < prototype/synthetic-fixtures.sha256; \
    cp --parents LICENSE THIRD_PARTY_NOTICES.md .dockerignore .gitattributes .gitignore compose.yaml prototype/synthetic-fixtures.sha256 prototype/v1d/corpus.py prototype/v1e/corpus.py prototype/v1g/corpus_manifest.json /workspace/
CMD ["npm", "run", "verify:container", "--", "--maxWorkers=1"]
