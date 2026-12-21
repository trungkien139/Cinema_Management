"""Published ports may differ per Windows host; container ports stay unchanged."""
DEFAULT_PORTS = {'catalog': 14006, 'seat': 14001, 'booking': 14003, 'payment': 14004, 'notification': 14005}

def published_port(config, node, service):
    value = config.get(service.upper() + '_PORT_' + node.upper())
    if value is None and service == 'payment' and config.get('NODE') == node:
        value = config.get('PAYMENT_HOST_PORT')
    port = int(str(value if value is not None else DEFAULT_PORTS[service]).strip().strip('"').strip("'"))
    if not 1024 <= port <= 65535:
        raise ValueError('Invalid published port for ' + node + '/' + service)
    return port
