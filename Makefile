# SPDX-License-Identifier: MIT
#
# luci-app-temp — Temperature widget for LuCI Status → Overview

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-temp
PKG_VERSION:=1.1.1
PKG_RELEASE:=1
PKG_LICENSE:=MIT
PKG_MAINTAINER:=Rustam Gayfiev

LUCI_TITLE:=Temperature widget for Status Overview
LUCI_DESCRIPTION:=Shows CPU/WiFi temperatures, fan state and pushed external sensors \
	(e.g. Shelly H&T temperature/humidity with a 24 h trend) on the Status Overview page \
	with colored gradient bars, session peak markers, configurable refresh interval \
	and warning/critical thresholds (editable from the UI).
LUCI_DEPENDS:=+luci-base
LUCI_PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
