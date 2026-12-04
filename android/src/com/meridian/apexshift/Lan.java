package com.meridian.apexshift;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

final class Lan implements Closeable {
    static final int RACE_PORT = 46238;
    static final int DISCOVERY_PORT = 46239;
    static final int MAX_LINE = 20000;
    private static final String REQUEST = "APEXSHIFT/1 DISCOVER";
    private static final String RESPONSE = "APEXSHIFT/1 ROOM ";
    private static final String PING = "{}";
    private static final AtomicInteger THREAD_ID = new AtomicInteger();
    private final ExecutorService workers = Executors.newCachedThreadPool(task -> {
        Thread thread = new Thread(task, "ApexLAN-" + THREAD_ID.incrementAndGet());
        thread.setDaemon(true);
        return thread;
    });
    private final ExecutorService control = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "ApexLAN-control");
        thread.setDaemon(true);
        return thread;
    });
    private final ConcurrentHashMap<String, Peer> peers = new ConcurrentHashMap<>();
    private final AtomicInteger ids = new AtomicInteger();
    private final Listener listener;
    private volatile ServerSocket server;
    private volatile DatagramSocket discovery;
    private volatile Peer host;
    private volatile String roomLabel;
    private volatile boolean discoverable;

    interface Listener {
        void event(String type, String id, String data);
    }

    Lan(Listener listener) {
        this.listener = listener;
    }

    void open(String label) {
        control.execute(() -> {
            stop();
            roomLabel = label.replaceAll("[\\r\\n]", " ").trim();
            final ServerSocket incoming;
            try {
                incoming = new ServerSocket();
                incoming.setReuseAddress(true);
                incoming.bind(new InetSocketAddress(RACE_PORT));
                server = incoming;
            } catch (IOException error) {
                listener.event("error", "", "Could not open the race port: " + error.getMessage());
                return;
            }
            discoverable = true;
            try {
                DatagramSocket responder = new DatagramSocket(DISCOVERY_PORT);
                discovery = responder;
                workers.execute(() -> advertise(responder));
            } catch (IOException error) {
                listener.event("notice", "", "Discovery is unavailable. Drivers can still join by IP.");
            }
            workers.execute(() -> accept(incoming));
            listener.event("hosting", "", localAddresses());
        });
    }

    void setDiscoverable(boolean value) {
        discoverable = value;
    }

    void join(String address) {
        control.execute(() -> {
            stop();
            if (!address.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) {
                listener.event("error", "", "Enter the host’s IPv4 address, such as 192.168.1.20.");
                return;
            }
            final InetAddress target;
            try {
                target = InetAddress.getByName(address);
                if (!(target instanceof Inet4Address) || target.isAnyLocalAddress() || target.isMulticastAddress()) {
                    throw new IOException("Invalid host address");
                }
            } catch (IOException error) {
                listener.event("error", "", "Enter a valid host IPv4 address.");
                return;
            }
            Socket socket = new Socket();
            try {
                socket.connect(new InetSocketAddress(target, RACE_PORT), 3500);
                Peer peer = new Peer("host", socket);
                host = peer;
                listener.event("connected", "host", "");
                peer.start();
            } catch (IOException error) {
                closeQuietly(socket);
                listener.event("error", "", "Could not join " + address + ". Check the address and Wi-Fi network.");
            }
        });
    }

    void browse() {
        workers.execute(() -> {
            Set<String> found = new LinkedHashSet<>();
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                socket.setSoTimeout(220);
                byte[] query = REQUEST.getBytes(StandardCharsets.UTF_8);
                Set<InetAddress> addresses = new LinkedHashSet<>();
                addresses.add(InetAddress.getByName("255.255.255.255"));
                Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                while (interfaces != null && interfaces.hasMoreElements()) {
                    NetworkInterface network = interfaces.nextElement();
                    if (!network.isUp() || network.isLoopback()) continue;
                    for (InterfaceAddress addr : network.getInterfaceAddresses()) {
                        if (addr.getBroadcast() != null) addresses.add(addr.getBroadcast());
                    }
                }
                for (InetAddress address : addresses) {
                    try {
                        socket.send(new DatagramPacket(query, query.length, address, DISCOVERY_PORT));
                    } catch (IOException ignored) {
                        // Another interface may still deliver the request.
                    }
                }
                long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1300);
                byte[] bytes = new byte[512];
                while (System.nanoTime() < deadline) {
                    DatagramPacket reply = new DatagramPacket(bytes, bytes.length);
                    try {
                        socket.receive(reply);
                    } catch (SocketTimeoutException ignored) {
                        continue;
                    }
                    String value = new String(bytes, 0, reply.getLength(), StandardCharsets.UTF_8);
                    String address = reply.getAddress().getHostAddress();
                    if (value.startsWith(RESPONSE) && found.add(address)) {
                        listener.event("room", address, value.substring(RESPONSE.length()));
                    }
                }
            } catch (IOException error) {
                listener.event("notice", "", "Discovery is unavailable. Enter the host’s IP address.");
            }
            listener.event("scanDone", "", "");
        });
    }

    private void advertise(DatagramSocket socket) {
        byte[] bytes = new byte[512];
        while (!socket.isClosed()) {
            DatagramPacket request = new DatagramPacket(bytes, bytes.length);
            try {
                socket.receive(request);
                if (!discoverable || !REQUEST.equals(new String(bytes, 0, request.getLength(), StandardCharsets.UTF_8))) continue;
                byte[] reply = (RESPONSE + roomLabel).getBytes(StandardCharsets.UTF_8);
                socket.send(new DatagramPacket(reply, reply.length, request.getSocketAddress()));
            } catch (IOException error) {
                if (!socket.isClosed()) listener.event("notice", "", "Room discovery stopped. Drivers can still join by IP.");
                return;
            }
        }
    }

    private void accept(ServerSocket incoming) {
        while (!incoming.isClosed()) {
            try {
                Socket socket = incoming.accept();
                if (peers.size() >= 8) {
                    closeQuietly(socket);
                    continue;
                }
                Peer peer = new Peer("driver" + ids.incrementAndGet(), socket);
                peers.put(peer.id, peer);
                if (server == incoming && !incoming.isClosed()) peer.start();
                else peer.close();
            } catch (IOException error) {
                if (!incoming.isClosed()) listener.event("notice", "", "The race socket stopped accepting connections.");
                return;
            }
        }
    }

    void send(String id, String message) {
        if (message.length() > MAX_LINE || message.indexOf('\r') >= 0 || message.indexOf('\n') >= 0) return;
        Peer peer = "host".equals(id) ? host : peers.get(id);
        if (peer != null && !peer.outbox.offer(message)) peer.close();
    }

    void leave() {
        control.execute(this::stop);
    }

    private void stop() {
        discoverable = false;
        ServerSocket incoming = server;
        server = null;
        closeQuietly(incoming);
        DatagramSocket broadcast = discovery;
        discovery = null;
        if (broadcast != null) broadcast.close();
        Peer client = host;
        host = null;
        if (client != null) client.close();
        peers.values().forEach(Peer::close);
    }

    @Override public void close() {
        try {
            control.execute(() -> {
                stop();
                workers.shutdownNow();
            });
            control.shutdown();
        } catch (RejectedExecutionException ignored) {
            // The Activity can only close the bridge once, but the transport is idempotent.
        }
    }

    private static void closeQuietly(Closeable value) {
        if (value == null) return;
        try {
            value.close();
        } catch (IOException ignored) {
            // This socket is already being discarded.
        }
    }

    private static String localAddresses() {
        Set<String> result = new LinkedHashSet<>();
        try {
            Enumeration<NetworkInterface> list = NetworkInterface.getNetworkInterfaces();
            while (list != null && list.hasMoreElements()) {
                NetworkInterface network = list.nextElement();
                if (!network.isUp() || network.isLoopback()) continue;
                for (InterfaceAddress item : network.getInterfaceAddresses()) {
                    InetAddress ip = item.getAddress();
                    if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) result.add(ip.getHostAddress());
                }
            }
        } catch (IOException ignored) {
            return "";
        }
        return String.join(" / ", result);
    }

    private final class Peer implements Closeable {
        final Socket socket;
        final String id;
        final ArrayBlockingQueue<String> outbox = new ArrayBlockingQueue<>(40);
        final AtomicBoolean closed = new AtomicBoolean();
        volatile Thread writer;

        Peer(String id, Socket socket) throws IOException {
            this.id = id;
            this.socket = socket;
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(8000);
        }

        void start() {
            workers.execute(this::read);
            workers.execute(this::write);
        }

        void read() {
            try (BufferedReader input = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder line = new StringBuilder(1024);
                int character;
                while ((character = input.read()) != -1) {
                    if (character == '\n') {
                        String message = line.toString();
                        if (!message.isEmpty() && !PING.equals(message)) listener.event("message", id, message);
                        line.setLength(0);
                    } else if (line.length() < MAX_LINE) {
                        line.append((char) character);
                    } else {
                        break;
                    }
                }
            } catch (IOException ignored) {
                // Removing the peer also tells the lobby or race that the connection closed.
            } finally {
                close();
            }
        }

        void write() {
            writer = Thread.currentThread();
            try (BufferedWriter output = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8))) {
                while (!closed.get()) {
                    String message = outbox.poll(2, TimeUnit.SECONDS);
                    output.write(message == null ? PING : message);
                    output.write('\n');
                    output.flush();
                }
            } catch (IOException | InterruptedException ignored) {
                // Removing the peer closes both directions.
            } finally {
                writer = null;
                close();
            }
        }

        @Override public void close() {
            if (!closed.compareAndSet(false, true)) return;
            closeQuietly(socket);
            Thread thread = writer;
            if (thread != null && thread != Thread.currentThread()) thread.interrupt();
            if ("host".equals(id)) {
                if (host == this) {
                    host = null;
                    listener.event("disconnected", id, "");
                }
            } else if (peers.remove(id, this)) {
                listener.event("disconnected", id, "");
            }
        }
    }
}
