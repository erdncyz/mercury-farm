package io.mercury;

import android.net.LocalServerSocket;
import android.net.LocalSocket;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Opens ports on an Android device, so that its apps can reach a service on another computer.
 * Mercury starts it with app_process and talks to it through adb, see lib/units/device/plugins/forward.
 *
 * Every connection to its local socket begins with one line:
 *
 *   listen PORT   Opens the port. The answer is "ok" or "error REASON". After that comes a line "open N" for
 *                 every app that connects. The port is open as long as this connection is.
 *   take N        Becomes the connection of that app. From here on both sides send blocks: four bytes with the
 *                 length, then the data. A block without data says that this side has nothing more to send.
 */
public final class Forward {
    private static final int BLOCK_SIZE = 64 * 1024;
    private static final int ROOT_UID = 0;
    private static final int SHELL_UID = 2000;

    private static final Map<Integer, ServerSocket> ports = new HashMap<>();
    private static final Map<Integer, Waiting> waiting = new ConcurrentHashMap<>();
    private static final AtomicInteger lastNumber = new AtomicInteger();

    /** An app that has connected to a port, until Mercury takes its connection. */
    private static final class Waiting {
        final Socket app;
        final ServerSocket server;

        Waiting(Socket app, ServerSocket server) {
            this.app = app;
            this.server = server;
        }
    }

    private interface Task {
        void run() throws IOException, InterruptedException;
    }

    public static void main(String[] args) throws IOException {
        LocalServerSocket server = new LocalServerSocket(args[0]);
        start(Forward::endWithMercury);
        System.out.println("ready");
        System.out.flush();
        while (true) {
            LocalSocket peer = server.accept();
            start(() -> serve(peer));
        }
    }

    /** Mercury started this program through adb. When that connection ends, nobody needs the program any more. */
    private static void endWithMercury() {
        try {
            while (System.in.read() >= 0) {
                // Nothing to read, only the end matters.
            }
        }
        catch (IOException e) {
            // That is an end, too.
        }
        System.exit(0);
    }

    private static void serve(LocalSocket peer) throws IOException, InterruptedException {
        try {
            int uid = peer.getPeerCredentials().getUid();
            if (uid != SHELL_UID && uid != ROOT_UID) {
                // Only adb may use it, not the apps on the device.
                return;
            }
            String[] request = readLine(peer.getInputStream()).split(" ");
            int number = Integer.parseInt(request[1]);
            if (request[0].equals("listen")) {
                listen(number, peer);
            }
            else {
                Waiting taken = waiting.remove(number);
                if (taken != null) {
                    carry(taken.app, peer);
                }
            }
        }
        finally {
            close(peer);
        }
    }

    private static void listen(int port, LocalSocket peer) throws IOException {
        OutputStream out = peer.getOutputStream();
        ServerSocket server;
        try {
            server = open(port);
        }
        catch (IOException | IllegalArgumentException e) {
            out.write(("error " + e.getMessage() + "\n").getBytes());
            return;
        }
        start(() -> {
            try {
                while (peer.getInputStream().read() >= 0) {
                    // Nothing to read, only the end matters.
                }
            }
            finally {
                server.close();
            }
        });
        try {
            out.write("ok\n".getBytes());
            while (true) {
                Socket app = server.accept();
                app.setTcpNoDelay(true);
                int number = lastNumber.incrementAndGet();
                waiting.put(number, new Waiting(app, server));
                out.write(("open " + number + "\n").getBytes());
            }
        }
        finally {
            server.close();
            for (Map.Entry<Integer, Waiting> entry : waiting.entrySet()) {
                if (entry.getValue().server == server && waiting.remove(entry.getKey()) != null) {
                    reset(entry.getValue().app);
                }
            }
        }
    }

    /** Only apps on the device reach the port. The same port again replaces the one from before. */
    private static ServerSocket open(int port) throws IOException {
        synchronized (ports) {
            ServerSocket before = ports.remove(port);
            if (before != null) {
                before.close();
            }
            ServerSocket server = new ServerSocket();
            try {
                server.setReuseAddress(true);
                server.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), port));
            }
            catch (IOException e) {
                server.close();
                throw e;
            }
            ports.put(port, server);
            return server;
        }
    }

    private static void carry(Socket app, LocalSocket peer) throws IOException, InterruptedException {
        boolean complete = false;
        try {
            Thread sending = start(() -> {
                try {
                    fromApp(app.getInputStream(), peer.getOutputStream());
                }
                catch (IOException e) {
                    // The other direction ends with the connection.
                    close(peer);
                }
            });
            toApp(new DataInputStream(peer.getInputStream()), app.getOutputStream());
            app.shutdownOutput();
            sending.join();
            complete = true;
        }
        finally {
            if (complete) {
                app.close();
            }
            else {
                reset(app);
            }
        }
    }

    private static void fromApp(InputStream in, OutputStream out) throws IOException {
        byte[] block = new byte[4 + BLOCK_SIZE];
        int length;
        do {
            length = Math.max(in.read(block, 4, BLOCK_SIZE), 0);
            block[0] = (byte) (length >> 24);
            block[1] = (byte) (length >> 16);
            block[2] = (byte) (length >> 8);
            block[3] = (byte) length;
            out.write(block, 0, 4 + length);
        }
        while (length > 0);
    }

    private static void toApp(DataInputStream in, OutputStream out) throws IOException {
        byte[] data = new byte[BLOCK_SIZE];
        for (int left = in.readInt(); left > 0; left = in.readInt()) {
            while (left > 0) {
                int length = in.read(data, 0, Math.min(left, BLOCK_SIZE));
                if (length < 0) {
                    throw new EOFException();
                }
                out.write(data, 0, length);
                left -= length;
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        StringBuilder line = new StringBuilder();
        for (int c = in.read(); c != '\n'; c = in.read()) {
            if (c < 0) {
                throw new EOFException();
            }
            line.append((char) c);
        }
        return line.toString();
    }

    /** The app notices that its connection broke, instead of taking half an answer for a whole one. */
    private static void reset(Socket app) throws IOException {
        app.setSoLinger(true, 0);
        app.close();
    }

    /** Closing alone would leave a thread that reads from the socket waiting for ever. */
    private static void close(LocalSocket peer) {
        try {
            peer.shutdownInput();
            peer.shutdownOutput();
        }
        catch (IOException e) {
            // Closed on the other side.
        }
        try {
            peer.close();
        }
        catch (IOException e) {
            // Closed already.
        }
    }

    private static Thread start(Task task) {
        Thread thread = new Thread(() -> {
            try {
                task.run();
            }
            catch (IOException | InterruptedException | RuntimeException e) {
                // One side is gone. The connection is closed where it was opened.
            }
        });
        thread.start();
        return thread;
    }
}
