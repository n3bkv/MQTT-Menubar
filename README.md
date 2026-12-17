# MQTT Menubar

![Menu bar showing outside temperature, battery voltage, wind gusts and network latency](docs/menu-bar.png)

Keep an eye on MQTT readings from your Mac’s menu bar. Pin up to **four readings** from any combination of **four brokers**. Click the menu bar to see up to **12 dashboard cards** and explore a week of local history.

**Version 1.2.0** · macOS 12 or later · Apple silicon and Intel · [MIT license](LICENSE)

MQTT Menubar subscribes to topics and never publishes commands. Use it to monitor a radio station, a weather sensor, a solar installation or anything else that sends data over MQTT.

## Take a look

| Dashboard | Reading detail |
| --- | --- |
| ![Dashboard with six readings from four brokers](docs/dashboard.png) | ![Wind gust history with low, average and high values](docs/chart.png) |

These screenshots use simulated readings. To try the dashboard without a broker or a Mac, download the ZIP, extract it and open [MQTT-Menubar-Preview.html](MQTT-Menubar-Preview.html) in a browser. Click a card, change the time range or rearrange the dashboard. The preview runs offline and resets when you reload the page.

## Install on macOS

1. On GitHub, select **Code → Download ZIP** and unzip the download.
2. Open Terminal. Type `bash` followed by a space.
3. Drag `Install.command` from the extracted folder into Terminal and press Return.
4. If macOS prompts you to install Apple’s Command Line Tools, finish that installation and repeat steps 2 and 3.
5. Allow Local Network access if prompted. Look for **MQTT** in the menu bar.

The installer builds the app on your Mac, signs it locally and runs self-tests before installing it in `~/Applications/MQTT Menubar.app`. You don’t need Homebrew, Node.js or Python to install it.

## Connect your first broker

All four broker slots start empty. You only need to configure one to get started.

1. Click **MQTT → Set up a broker** and select **Broker A**.
2. Enter a name and the broker’s hostname or IP address. Enter the port separately. Leave `mqtt://` and `mqtts://` out of the host field.
3. Match your broker’s connection settings. Common ports are `1883` for plain TCP and `8883` for TLS. For TLS, check **Use TLS** and use a certificate your Mac trusts.
4. Enter your username and password if required. Click **Save & connect**.
5. To add more brokers, open **MQTT Settings** and save each of the other slots separately.

Each broker connects independently. You can monitor the same topic on two different brokers and keep their readings separate.

## Add a reading

Click **Browse topics**, select a broker and click **Start scan**. The app listens for 60 seconds. Use `#` for ordinary topics, a filter such as `home/weather/#` to narrow the results or `$SYS/#` for broker statistics if available.

Select a topic and choose a field if the message contains JSON. Set the display name, unit and decimal places. Check **Pin to menu bar**, give it a short menu label and click **Add reading**.

If you already know the exact topic, choose **Enter manually**. Leave **JSON path** blank for a single value. For a JSON object or array, use a JSON Pointer as shown below.

| Topic | Example message | JSON path | Menu bar |
| --- | --- | --- | --- |
| `home/weather/outside` | `{"temperature_f":73.3,"humidity_pct":28}` | `/temperature_f` | Air 73.3°F |
| `home/power/battery` | `13.80` | Leave blank | Bat 13.80V |
| `home/rack/sensors` | `{"rack":{"fans":[1200,1240]}}` | `/rack/fans/0` | Fan 1200rpm |
| `home/garage/door` | `Closed` | Leave blank | Door Closed |

To see both temperature and humidity, add the same weather topic again and select `/humidity_pct`. To keep the two decimal places in the battery example, set **Decimal places** to **2**.

## Use the dashboard

- Click a card to see its topic, source and history over 1 hour, 6 hours, 24 hours or 7 days.
- Choose **Edit dashboard** to reorder cards and change which readings appear in the menu bar. Edit an individual reading to change its color, chart style or width.
- A `~` marks a retained message. Its original measurement time is unknown, so receiving it again does not add a fresh chart point.
- A `!` means a reading needs attention. Open the dashboard to check for a stale value, a disconnected broker or a subscription error.
- Right-click the menu bar item for **MQTT Settings**, **Diagnostics**, **Reconnect** and **Quit MQTT Menubar**.

The app keeps the last live numeric or Boolean reading per minute for up to seven days. Text readings show changes instead of a numeric chart. History accumulates while the app is running and receiving messages.

## Connections and privacy

MQTT Menubar uses MQTT 3.1.1 over TCP or TLS and requests QoS 0 subscriptions. A broker account with read access to the topics you want to monitor is sufficient. Plain TCP sends credentials and readings in clear text. Use TLS on untrusted networks.

Passwords are stored in macOS Keychain. Settings are saved in macOS preferences and reading history stays in `~/Library/Application Support/MQTTMenubar/`. Changing the host, port, TLS setting or username opens a separate history for that broker. Reenter the password when making those changes.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| No topics in a scan | Check the selected broker and filter. A quiet topic appears only if a retained message is available or a new message arrives during the scan. Try entering it manually. |
| A subscription is denied | Check your account’s read permissions. A broker may allow a specific topic while denying `#`. |
| A reading goes stale | The default is 15 minutes. Increase the interval in that broker’s settings for slow sensors or enter `0` to turn off stale warnings. |
| A broker is offline | Open **Diagnostics** and check the host, port, TLS settings and login. Reconnect that broker after correcting the problem. |

## Update

Quit MQTT Menubar, download the latest source and run `Install.command` again. The installer saves the previous app in `~/Library/Application Support/MQTTMenubar/Backups/`. Your settings and history are stored separately from the app.

## License

Released under the [MIT License](LICENSE). Copyright © 2026 n3bkv.

---

## Support This Project

If you find this useful, star ⭐ the repo! It helps others discover it.

---

## More Info

- [Ham Radio Hacks](https://hamradiohacks.blogspot.com)
- [n3bkv on GitHub](https://github.com/n3bkv)
