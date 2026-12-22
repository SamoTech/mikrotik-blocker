# RouterOS 7.21.4 — sanitized comprehensive audit fixture
# Note: contains synthetic documentation addresses (RFC 5737) and zero real credentials.
/system identity
set name="lab-edge-ros7"
/system logging
add action=memory topics=info
add action=memory topics=error
/ip service
set telnet disabled=no
set ftp disabled=no
set www disabled=no
set winbox disabled=no address=""
set ssh disabled=no address=192.0.2.0/24
/ip dns
set allow-remote-requests=yes servers=1.1.1.1,9.9.9.9
/ip neighbor discovery-settings
set discover-interface-list=all
/ip proxy
set enabled=yes port=8080
/ip socks
set enabled=yes port=1080
/tool mac-server
set allowed-interface-list=all
/tool mac-server mac-winbox
set allowed-interface-list=LAN
/tool bandwidth-server
set enabled=yes authenticate=no
/user
add name=admin group=full disabled=no
/ip address
add address=192.0.2.1/24 interface=bridge-lan comment="LAN gateway"
/ip firewall filter
add chain=forward action=fasttrack-connection connection-state=established,related \
  comment="fasttrack test"
add chain=input action=drop protocol=tcp dst-port=22,8291,8728,8729 in-interface-list=WAN comment="drop mgmt"
/ip firewall nat
add chain=srcnat action=masquerade out-interface-list=WAN comment="default NAT"
