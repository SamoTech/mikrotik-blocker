# RouterOS 6.49.18 — sanitized legacy hardening fixture
/system identity
set name="lab-branch-ros6"
/system logging
add action=remote topics=critical
add action=remote topics=account
/ip service
set telnet disabled=yes
set ftp disabled=yes
set www disabled=yes
set api disabled=yes
set winbox disabled=no address=192.0.2.0/24
set ssh disabled=no address=192.0.2.0/24
/ip dns
set allow-remote-requests=yes servers=1.1.1.1
/ip neighbor discovery-settings
set discover-interface-list=LAN
/tool mac-server
set allowed-interface-list=LAN
/tool mac-server mac-winbox
set allowed-interface-list=LAN
/tool bandwidth-server
set enabled=no
/ip firewall filter
add chain=input action=accept connection-state=established,related comment="stateful input"
add chain=input action=drop protocol=udp dst-port=53 in-interface-list=WAN comment="drop WAN DNS udp"
add chain=input action=drop protocol=tcp dst-port=53 in-interface-list=WAN comment="drop WAN DNS tcp"
add chain=input action=drop protocol=tcp dst-port=22,8291,8728,8729 in-interface-list=WAN comment="drop WAN mgmt"
/ipv6 firewall filter
add chain=input action=accept connection-state=established,related comment="ipv6 stateful"
add chain=input action=drop in-interface-list=WAN comment="ipv6 drop WAN"
