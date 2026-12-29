package helper

import "net"

// IsInternalIP reports whether ip belongs to the server itself or its private network, cloud metadata included.
func IsInternalIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast()
}
