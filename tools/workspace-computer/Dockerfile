# The agents' computer: what a chat's sandbox runs (locally as a Docker container, on AWS as the E2B template built
# from this image). Our services prepare it per chat: the eos manifest, the skills in /skills, CONTEXT.md.
FROM node:24-bookworm-slim

ARG TOOLKIT_VERSION=0.4.2
ARG TARGETARCH

# The usual tools, plus document and picture tools the skills use (PDF text and pages, ImageMagick, spreadsheets).
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates curl git jq ripgrep less file unzip zip procps \
      python3 python3-pip python3-venv poppler-utils imagemagick \
      fontconfig fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
# ImageMagick's default policy caps memory at 256 MB and pictures at 16k pixels a side, which a contact sheet of a few
# dozen camera photos exceeds ("cache resources exhausted"); raise them within the computer's 2 GB.
RUN policy="$(ls /etc/ImageMagick-*/policy.xml)" \
  && sed -i -E 's#(name="memory" value=)"[^"]*"#\1"1GiB"#; s#(name="map" value=)"[^"]*"#\1"2GiB"#; s#(name="area" value=)"[^"]*"#\1"256MP"#; s#(name="disk" value=)"[^"]*"#\1"4GiB"#; s#(name="width" value=)"[^"]*"#\1"64KP"#; s#(name="height" value=)"[^"]*"#\1"64KP"#' "$policy"
RUN pip3 install --no-cache-dir --break-system-packages pandas openpyxl xlrd pypdf pdfplumber python-docx csvkit

# kaboo-workspace's toolkit, one executable under four names: eos (the store's tool), view, tasks (background work),
# and git's credential helper.
RUN arch="$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x64)" \
  && curl -fsSL -o /usr/local/bin/kaboo-workspace-toolkit \
       "https://github.com/gl-pgege/kaboo-workspace/releases/download/v${TOOLKIT_VERSION}/kaboo-workspace-toolkit-linux-${arch}" \
  && chmod 755 /usr/local/bin/kaboo-workspace-toolkit \
  && ln -s kaboo-workspace-toolkit /usr/local/bin/eos \
  && ln -s kaboo-workspace-toolkit /usr/local/bin/view \
  && ln -s kaboo-workspace-toolkit /usr/local/bin/tasks \
  && ln -s kaboo-workspace-toolkit /usr/local/bin/git-credential-kaboo \
  && git config --system credential.helper kaboo \
  && git config --system user.name 'EndofSzn Assistant' \
  && git config --system user.email assistant@endofszn.invalid \
  && git config --system init.defaultBranch main

# The agent works as an ordinary user in /home/agent. Skills are synced (read-only) into /opt/kaboo/skills, a folder
# whose parent the agent's user owns (the sync swaps the folder whole); agents read them at /skills.
RUN useradd --create-home --home-dir /home/agent --shell /bin/bash agent \
  && mkdir -p /opt/kaboo/skills /home/agent/files /home/agent/work /home/agent/.kaboo-workspace \
  && ln -s /opt/kaboo/skills /skills \
  && chown -R agent:agent /opt/kaboo /home/agent
ENV KABOO_WORKSPACE_MANIFEST=/home/agent/.kaboo-workspace/manifest.json
USER agent
WORKDIR /home/agent
CMD ["sleep", "infinity"]
