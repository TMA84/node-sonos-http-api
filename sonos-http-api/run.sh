#!/usr/bin/with-contenv bashio

ANNOUNCE_VOLUME=$(bashio::config 'announce_volume')

CONFIG_DIR="/config"
SETTINGS_FILE="/app/settings.json"

# Check if user provided a custom settings.json in addon_config
if [ -f "${CONFIG_DIR}/settings.json" ]; then
  bashio::log.info "Using custom settings.json from addon config"
  cp "${CONFIG_DIR}/settings.json" "${SETTINGS_FILE}"
else
  bashio::log.info "Generating settings.json from add-on options"
  cat > "${SETTINGS_FILE}" <<EOF
{
  "port": 5005,
  "ip": "0.0.0.0",
  "announceVolume": ${ANNOUNCE_VOLUME}
}
EOF
fi

# Link presets from addon_config if they exist
if [ -d "${CONFIG_DIR}/presets" ]; then
  bashio::log.info "Linking presets from addon config"
  rm -rf /app/presets
  ln -s "${CONFIG_DIR}/presets" /app/presets
fi

# Link clips from addon_config if they exist
if [ -d "${CONFIG_DIR}/clips" ]; then
  bashio::log.info "Linking clips from addon config"
  rm -rf /app/static/clips
  ln -s "${CONFIG_DIR}/clips" /app/static/clips
fi

# The Home Assistant watchdog checks the port configured under "Network". With
# host networking nothing maps it to 5005 for us, so the server has to listen on
# it as well. 5005 itself stays open because Ingress depends on it.
HOST_PORT=$(bashio::api.supervisor GET /addons/self/info false '.network["5005/tcp"] // empty') || HOST_PORT=""
if [[ "${HOST_PORT}" =~ ^[0-9]+$ ]] && [ "${HOST_PORT}" -ne 5005 ]; then
  bashio::log.info "Also listening on configured port ${HOST_PORT}"
  export SONOS_HTTP_API_EXTRA_PORT="${HOST_PORT}"
fi

bashio::log.info "Starting Sonos HTTP API on port 5005"
exec node /app/server.js
